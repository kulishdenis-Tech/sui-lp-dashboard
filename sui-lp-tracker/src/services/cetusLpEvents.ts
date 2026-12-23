import type { EventType, PositionEvent } from '@/types'
import { suiClient } from '@/services/suiClient'
import { normalizeStructTag, normalizeSuiAddress } from '@mysten/sui/utils'
import Decimal from 'decimal.js'
import {
	loadLpCacheEntry,
	saveLpCacheEntry,
	type RawEventRow,
} from '@/services/lpEventIdbCache'
import { PROTOCOL_PACKAGES } from '@/utils/constants'
import { querySenderAndMoveEventTypes } from '@/services/querySenderMoveEvents'
import {
	clearCetusPageCursor,
	loadCetusPageCursor,
	saveCetusPageCursor,
} from '@/services/cetusPageCursor'

// ---------------------------------------------------------------------------
// Event type detection
// ---------------------------------------------------------------------------

/**
 * Cetus CLMM LP lifecycle event struct names (V1 + V2).
 * Source: Cetus SDK switch block in event processing code.
 */
const CETUS_LP_EVENT_STRUCT_SET = new Set([
	'AddLiquidityEvent',
	'RemoveLiquidityEvent',
	'AddLiquidityV2Event',
	'RemoveLiquidityV2Event',
	'CollectFeeEvent',
	'CollectRewardEvent',
	'CollectRewardV2Event',
	'HarvestEvent',
	'ClosePositionEvent',
	'OpenPositionEvent',
])

const CETUS_STRUCT_TO_EVTYPE: Record<string, EventType> = {
	AddLiquidityEvent: 'add_liquidity',
	AddLiquidityV2Event: 'add_liquidity',
	RemoveLiquidityEvent: 'remove_liquidity',
	RemoveLiquidityV2Event: 'remove_liquidity',
	CollectFeeEvent: 'collect_fee',
	CollectRewardEvent: 'collect_reward',
	CollectRewardV2Event: 'collect_reward',
	HarvestEvent: 'collect_reward',
	ClosePositionEvent: 'close_position',
	OpenPositionEvent: 'open_position',
}

/** Structs whose typed query may live under upgrade packages (not CETUS_CLMM alone). */
const CETUS_V2_STRUCTS = new Set([
	'AddLiquidityV2Event',
	'RemoveLiquidityV2Event',
	'OpenPositionEvent',
	'CollectRewardV2Event',
])

/**
 * Extract Move struct name, stripping generic type parameters first.
 * e.g. "pkg::pool::AddLiquidityEvent<0x2::sui::SUI, ...>" → "AddLiquidityEvent"
 */
function structNameFromType(type: string): string {
	const bare = type.indexOf('<') >= 0 ? type.slice(0, type.indexOf('<')) : type
	const p = bare.split('::')
	return p[p.length - 1] ?? ''
}

export function isCetusLpEventType(type: string): boolean {
	return CETUS_LP_EVENT_STRUCT_SET.has(structNameFromType(type))
}

// ---------------------------------------------------------------------------
// Parsing helpers
// ---------------------------------------------------------------------------

type Parsed = Record<string, unknown>

function readU64String(v: unknown): string {
	if (typeof v === 'string' && /^\d+$/.test(v)) return v
	if (typeof v === 'number' && Number.isFinite(v) && v >= 0) return String(Math.floor(v))
	return '0'
}

function rawToHuman(raw: string, d: number): number {
	if (!/^\d+$/.test(raw) || d < 0) return 0
	try {
		return new Decimal(raw).div(new Decimal(10).pow(d)).toNumber()
	} catch {
		return 0
	}
}

function normSafe(id: string): string | null {
	try {
		return normalizeSuiAddress(id)
	} catch {
		return null
	}
}

/**
 * Try to read the position object ID from event parsedJson.
 * CLMM: CollectFee/Reward use `position`; add/remove may use `position` / `pos`.
 * DLMM (`@cetusprotocol/dlmm` pool events): Add/Remove/Close use `position_id`;
 * CollectFee/Reward use `position`.
 */
function readPositionFromEvent(pj: Parsed): string | null {
	for (const key of ['position', 'position_id', 'wrapped_position_id', 'pos', 'pos_id'] as const) {
		const v = pj[key]
		if (typeof v === 'string' && v.startsWith('0x')) {
			return normSafe(v)
		}
	}
	return null
}

/**
 * Extract reward coin type from a generic Cetus CollectReward event type string.
 * e.g. "pkg::pool::CollectRewardEvent<CoinA, CoinB, RewardCoin>" → "RewardCoin" normalized.
 */
/** Cetus `CollectRewardV2Event` stores the coin in `rewarder_type.name` without a `0x` prefix. */
function coinTypeFromRewardField(v: unknown): string | null {
	const name =
		typeof v === 'string'
			? v
			: v && typeof v === 'object' && typeof (v as { name?: unknown }).name === 'string'
				? (v as { name: string }).name
				: ''
	let raw = name.trim()
	if (!raw) return null
	if (!raw.startsWith('0x') && /^[0-9a-fA-F]{1,64}::/.test(raw)) raw = `0x${raw}`
	try {
		return normalizeStructTag(raw)
	} catch {
		return raw
	}
}

function splitTypeParams(type: string): string[] {
	const match = type.match(/<(.+)>$/)
	if (!match) return []
	let depth = 0
	const params: string[] = []
	let cur = ''
	for (const ch of match[1]!) {
		if (ch === '<') { depth++; cur += ch }
		else if (ch === '>') { depth--; cur += ch }
		else if (ch === ',' && depth === 0) { params.push(cur.trim()); cur = '' }
		else { cur += ch }
	}
	if (cur.trim()) params.push(cur.trim())
	return params
}

/** Pool coin types from `Add/RemoveLiquidity*Event<CoinA, CoinB>`. */
export function cetusPoolCoinsFromEventType(type: string): { coinTypeA: string; coinTypeB: string } | null {
	const params = splitTypeParams(type)
	if (params.length < 2) return null
	try {
		return {
			coinTypeA: normalizeStructTag(params[0]!),
			coinTypeB: normalizeStructTag(params[1]!),
		}
	} catch {
		return null
	}
}

function readCetusI32(val: unknown): number | null {
	let bits: number
	if (val != null && typeof val === 'object') {
		const o = val as Record<string, unknown>
		const fields = o.fields && typeof o.fields === 'object' ? (o.fields as Record<string, unknown>) : o
		if (fields.bits == null) return null
		bits = Number(fields.bits)
	} else if (typeof val === 'number' || typeof val === 'string') {
		bits = Number(val)
	} else {
		return null
	}
	if (!Number.isFinite(bits)) return null
	return bits > 0x7fff_ffff ? bits - 0x1_0000_0000 : bits
}

export type CetusBurnedPositionSeed = {
	objectId: string
	poolId: string
	coinTypeA: string
	coinTypeB: string
	lowerTick: number
	upperTick: number
	/** Bin pool (DLMM): its close event uses `position_id`, and the CLMM pool read has no fee tier for it. */
	dlmm?: boolean
}

/**
 * Positions whose NFT was burned by `ClosePositionEvent`.
 * Coin types and ticks come from the add/remove events in the same wallet scan.
 */
export function cetusBurnedSeedsFromWalletMap(
	rawByPosition: Map<string, { type: string; parsedJson?: unknown }[]>,
): CetusBurnedPositionSeed[] {
	const out: CetusBurnedPositionSeed[] = []
	for (const [pid, evs] of rawByPosition) {
		const close = evs.find((e) => structNameFromType(e.type) === 'ClosePositionEvent')
		if (!close?.parsedJson || typeof close.parsedJson !== 'object') continue
		const closePj = close.parsedJson as Parsed
		const poolRaw = typeof closePj.pool === 'string' ? closePj.pool : ''
		const poolId = poolRaw ? normSafe(poolRaw) : null
		if (!poolId) continue

		let coinTypeA = ''
		let coinTypeB = ''
		let lowerTick = 0
		let upperTick = 0
		let haveTicks = false
		// Prefer ticks on ClosePositionEvent itself when present.
		{
			const lo = readCetusI32(closePj.tick_lower)
			const hi = readCetusI32(closePj.tick_upper)
			if (lo != null && hi != null) {
				lowerTick = lo
				upperTick = hi
				haveTicks = true
			}
			const closePair = cetusPoolCoinsFromEventType(close.type)
			if (closePair) {
				coinTypeA = closePair.coinTypeA
				coinTypeB = closePair.coinTypeB
			}
		}
		for (const ev of evs) {
			const name = structNameFromType(ev.type)
			const pair = cetusPoolCoinsFromEventType(ev.type)
			if (pair && (!coinTypeA || !coinTypeB)) {
				coinTypeA = pair.coinTypeA
				coinTypeB = pair.coinTypeB
			}
			if (
				name !== 'AddLiquidityEvent' &&
				name !== 'AddLiquidityV2Event' &&
				name !== 'RemoveLiquidityEvent' &&
				name !== 'RemoveLiquidityV2Event' &&
				name !== 'OpenPositionEvent'
			) {
				continue
			}
			if (!ev.parsedJson || typeof ev.parsedJson !== 'object') continue
			const pj = ev.parsedJson as Parsed
			const lo = readCetusI32(pj.tick_lower)
			const hi = readCetusI32(pj.tick_upper)
			if (lo != null && hi != null) {
				lowerTick = lo
				upperTick = hi
				haveTicks = true
			}
		}
		// Close without recoverable ticks still counts as burned (ticks default 0).
		if (!haveTicks) {
			lowerTick = 0
			upperTick = 0
		}
		const dlmm = typeof closePj.position_id === 'string' && closePj.position == null
		out.push({ objectId: pid, poolId, coinTypeA, coinTypeB, lowerTick, upperTick, ...(dlmm ? { dlmm } : {}) })
	}
	return out
}

function extractRewardCoinType(type: string): string | null {
	const match = type.match(/<(.+)>$/)
	if (!match) return null
	// Split type params handling nested generics
	let depth = 0
	const params: string[] = []
	let cur = ''
	for (const ch of match[1]!) {
		if (ch === '<') { depth++; cur += ch }
		else if (ch === '>') { depth--; cur += ch }
		else if (ch === ',' && depth === 0) { params.push(cur.trim()); cur = '' }
		else { cur += ch }
	}
	if (cur.trim()) params.push(cur.trim())
	if (params.length === 0) return null
	const last = params[params.length - 1]!
	try {
		return normalizeStructTag(last)
	} catch {
		return last
	}
}

function symbolTailFromCoinType(ct: string): string {
	const parts = ct.split('::')
	return (parts[parts.length - 1] ?? '').trim() || '—'
}

// ---------------------------------------------------------------------------
// Event → PositionEvent mapper
// ---------------------------------------------------------------------------

type RawEvent = {
	type: string
	parsedJson?: unknown
	id?: { eventSeq: string; txDigest: string }
	timestampMs?: string | number | null
}

/**
 * One raw event → the position events it stands for.
 *
 * A DLMM `ClosePositionEvent` also carries the withdrawn amounts and the last fees; there is no separate
 * RemoveLiquidity / CollectFee event in that transaction. Without them a closed DLMM position looked like
 * a −100% loss.
 */
export function parseCetusEvents(
	ev: RawEvent,
	txDigest: string,
	timestampSec: number,
	positionIdNorm: string,
	tokenADecimals: number,
	tokenBDecimals: number,
): PositionEvent[] {
	const main = parseCetusEvent(ev, txDigest, timestampSec, positionIdNorm, tokenADecimals, tokenBDecimals)
	if (!main) return []
	if (main.type !== 'close_position') return [main]
	const pj = ev.parsedJson as Parsed
	const amountA = rawToHuman(readU64String(pj.total_amount_a), tokenADecimals)
	const amountB = rawToHuman(readU64String(pj.total_amount_b), tokenBDecimals)
	const feeA = rawToHuman(readU64String(pj.fee_a), tokenADecimals)
	const feeB = rawToHuman(readU64String(pj.fee_b), tokenBDecimals)
	const out: PositionEvent[] = []
	if (amountA > 0 || amountB > 0) {
		out.push({ ...main, id: `${main.id}:remove`, type: 'remove_liquidity', tokenAAmount: amountA, tokenBAmount: amountB })
	}
	if (feeA > 0 || feeB > 0) {
		out.push({ ...main, id: `${main.id}:fee`, type: 'collect_fee', feeAmountA: feeA, feeAmountB: feeB })
	}
	out.push(main)
	return out
}

/**
 * Map one raw Cetus chain event to a PositionEvent.
 * Returns null if the event doesn't belong to positionIdNorm.
 *
 * positionIdNorm: may be null when we want all positions (wallet-wide scan).
 * poolId: optional pool ID used to attribute liquidity events that lack a 'position' field.
 */
export function parseCetusEvent(
	ev: RawEvent,
	txDigest: string,
	timestampSec: number,
	positionIdNorm: string,
	tokenADecimals: number,
	tokenBDecimals: number,
): PositionEvent | null {
	if (!ev.parsedJson || typeof ev.parsedJson !== 'object') return null
	if (!isCetusLpEventType(ev.type)) return null

	const struct = structNameFromType(ev.type)
	const et = CETUS_STRUCT_TO_EVTYPE[struct]
	if (!et) return null

	const pj = ev.parsedJson as Parsed

	// Verify position when the event carries that field
	const pidInEvent = readPositionFromEvent(pj)
	if (pidInEvent && pidInEvent !== positionIdNorm) return null

	const seq = ev.id?.eventSeq != null ? String(ev.id.eventSeq) : '0'
	const id = `${txDigest}::${seq}`

	let tokenAAmount = 0
	let tokenBAmount = 0
	let feeAmountA = 0
	let feeAmountB = 0
	let liquidityDelta = 0
	const rewardAmount = 0
	let rewardToken = ''
	let rewardCoinType: string | undefined
	let rewardRawAmount: string | undefined

	if (et === 'add_liquidity' || et === 'remove_liquidity') {
		// CLMM: amount_a/b; DLMM Add/RemoveLiquidityEvent: total_amount_a/b
		tokenAAmount = rawToHuman(
			readU64String(pj.amount_a ?? pj.total_amount_a),
			tokenADecimals,
		)
		tokenBAmount = rawToHuman(
			readU64String(pj.amount_b ?? pj.total_amount_b),
			tokenBDecimals,
		)
		const liqRaw = readU64String(pj.liquidity)
		liquidityDelta = liqRaw.length < 22 ? parseFloat(liqRaw) : 0
	} else if (et === 'collect_fee') {
		// CLMM: amount_a/b; DLMM CollectFeeEvent: fee_a/b
		feeAmountA = rawToHuman(readU64String(pj.amount_a ?? pj.fee_a), tokenADecimals)
		feeAmountB = rawToHuman(readU64String(pj.amount_b ?? pj.fee_b), tokenBDecimals)
	} else if (et === 'collect_reward') {
		rewardRawAmount = readU64String(pj.amount ?? pj.reward_amount)
		const ct =
			coinTypeFromRewardField(pj.rewarder_type) ??
			coinTypeFromRewardField(pj.reward_type) ??
			coinTypeFromRewardField(pj.reward) ??
			extractRewardCoinType(ev.type)
		if (ct) {
			rewardCoinType = ct
			rewardToken = symbolTailFromCoinType(ct)
		}
	}

	return {
		id,
		txDigest,
		type: et,
		timestamp: Math.floor(Number.isFinite(timestampSec) && timestampSec > 0 ? timestampSec : 0),
		positionId: positionIdNorm,
		protocol: 'cetus',
		tokenAAmount,
		tokenBAmount,
		liquidityDelta,
		feeAmountA,
		feeAmountB,
		rewardAmount,
		rewardToken,
		rewardCoinType,
		rewardRawAmount,
		priceA_USD: null,
		priceB_USD: null,
		valueUsdA: null,
		valueUsdB: null,
		valueUsdReward: null,
		totalValueUSD: null,
		priceUnavailable: true,
		priceAtTxApproximate: false,
		priceSource: null,
	}
}

// ---------------------------------------------------------------------------
// Reward decimals hydration
// ---------------------------------------------------------------------------

export async function hydrateCetusRewardAmounts(events: PositionEvent[]): Promise<void> {
	const need = events.filter(
		(e) => e.type === 'collect_reward' && e.rewardRawAmount && e.rewardCoinType,
	)
	await Promise.all(
		need.map(async (ev) => {
			const ct = ev.rewardCoinType!.trim()
			let decimals = 9
			try {
				const m = await suiClient.getCoinMetadata({ coinType: ct })
				if (typeof m?.decimals === 'number' && m.decimals >= 0) decimals = m.decimals
			} catch {
				decimals = 9
			}
			ev.rewardAmount = rawToHuman(ev.rewardRawAmount!, decimals)
			ev.rewardRawAmount = undefined
		}),
	)
}

// ---------------------------------------------------------------------------
// Wallet-wide Cetus event scan (Sender-based — works on all RPC nodes)
// ---------------------------------------------------------------------------

/**
 * Max pages for the full cold-start Sender scan (100 × 50 = 5 000 events).
 * Raised from 50 → 100 to match Momentum's Sender depth and catch older open positions.
 * Closed positions that fall outside this window are served via IDB TX cache.
 */
const MAX_EVENT_PAGES = 100
const EVENTS_PER_PAGE = 50
/** Delta scan: only re-scan the last N pages on warm start. */
const MAX_CETUS_DELTA_PAGES = 5
/** Overlap window to avoid missing events at the delta boundary (seconds). */
const CETUS_DELTA_OVERLAP_SEC = 3 * 3600 // 3 hours

// ---------------------------------------------------------------------------
// IDB ↔ ChainEvent conversion helpers
// ---------------------------------------------------------------------------

type ChainEventLike = {
	type: string
	parsedJson?: unknown
	id: { eventSeq: string; txDigest: string }
	timestampMs: string | number | null | undefined
}

function chainEventToRow(pid: string, ev: ChainEventLike): RawEventRow {
	return {
		pid,
		digest: ev.id.txDigest,
		tsSec: ev.timestampMs != null ? parseInt(String(ev.timestampMs), 10) / 1000 : 0,
		event: { type: ev.type, parsedJson: ev.parsedJson, id: ev.id },
	}
}

function rowToChainEvent(row: RawEventRow): ChainEventLike {
	return {
		type: row.event.type,
		parsedJson: row.event.parsedJson,
		id: { eventSeq: row.event.id?.eventSeq ?? '0', txDigest: row.digest },
		timestampMs: String(Math.floor(row.tsSec * 1000)),
	}
}

/** Convert eventsByPosition map → IDB rows (flat list). */
function eventMapToRows(evByPos: Map<string, ChainEventLike[]>): RawEventRow[] {
	const rows: RawEventRow[] = []
	for (const [pid, evs] of evByPos) {
		for (const ev of evs) rows.push(chainEventToRow(pid, ev))
	}
	return rows
}

/** Reconstruct eventsByPosition map from IDB rows. */
function rowsToEventMap(rows: RawEventRow[]): Map<string, ChainEventLike[]> {
	const m = new Map<string, ChainEventLike[]>()
	for (const row of rows) {
		const arr = m.get(row.pid) ?? []
		arr.push(rowToChainEvent(row))
		m.set(row.pid, arr)
	}
	return m
}

/** Save Cetus Sender scan results to IDB (fire-and-forget). */
function saveCetusSenderCache(
	walletNorm: string,
	evByPos: Map<string, ChainEventLike[]>,
	historyPartial = false,
): void {
	const rows = eventMapToRows(evByPos)
	const lastEventTs = rows.length > 0 ? Math.max(...rows.map((r) => r.tsSec)) : 0
	void saveLpCacheEntry({
		id: `${walletNorm}|cetus`,
		walletNorm,
		protocol: 'cetus',
		rows,
		lastEventTs,
		seenPkgs: [],
		historyPartial,
		fullScanDoneAt: Date.now(),
	})
}

/**
 * Cetus CLMM LP event Move type paths.
 * V1 structs keep the original package id; V2 structs (Add/RemoveLiquidityV2,
 * OpenPosition, CollectRewardV2) were published under upgrade packages —
 * query all candidate packages so typed GraphQL does not miss them.
 */
const CETUS_EVENT_STRUCTS = [
	'AddLiquidityEvent',
	'RemoveLiquidityEvent',
	'AddLiquidityV2Event',
	'RemoveLiquidityV2Event',
	'CollectFeeEvent',
	'CollectRewardEvent',
	'CollectRewardV2Event',
	'HarvestEvent',
	'ClosePositionEvent',
	'OpenPositionEvent',
] as const

const CETUS_TYPED_PACKAGES = [
	PROTOCOL_PACKAGES.CETUS_CLMM,
	PROTOCOL_PACKAGES.CETUS_CLMM_V2,
	PROTOCOL_PACKAGES.CETUS_CLMM_REWARD_V2,
] as const

/** Exported for unit tests — full typed Move paths across Cetus packages. */
export function buildCetusTypedEventPaths(): string[] {
	const paths: string[] = []
	for (const pkg of CETUS_TYPED_PACKAGES) {
		for (const s of CETUS_EVENT_STRUCTS) {
			paths.push(`${pkg}::pool::${s}`)
		}
	}
	return paths
}

const CETUS_TYPED_EVENT_PATHS = buildCetusTypedEventPaths()

function isCriticalEmptyTypedPath(typePath: string): boolean {
	const struct = typePath.split('::').pop() ?? ''
	if (!CETUS_V2_STRUCTS.has(struct) && struct !== 'ClosePositionEvent' && struct !== 'RemoveLiquidityEvent') {
		return false
	}
	// Prefer the package that actually owns the V2 struct
	if (struct === 'CollectRewardV2Event') {
		return typePath.startsWith(PROTOCOL_PACKAGES.CETUS_CLMM_REWARD_V2)
	}
	if (CETUS_V2_STRUCTS.has(struct)) {
		return typePath.startsWith(PROTOCOL_PACKAGES.CETUS_CLMM_V2)
	}
	return typePath.startsWith(PROTOCOL_PACKAGES.CETUS_CLMM)
}

/**
 * Scan ALL Cetus LP lifecycle events emitted by walletAddress.
 *
 * Strategy: `queryEvents({ Sender: walletAddress })` — indexed on every Sui fullnode.
 * The InputObject/ChangedObject TX filter requires a specialised indexer not available
 * on the default Mysten mainnet RPC.
 *
 * IDB warm-start: on subsequent loads only the last MAX_CETUS_DELTA_PAGES pages are
 * re-scanned, dramatically reducing cold-vs-warm RPC cost from 50 → 5 pages.
 *
 * Returns a Map from normalised positionId → raw event list.
 * Events without a 'position' field in parsedJson are attributed via the TX's
 * CollectFee/CollectReward events that share the same digest, or skipped.
 */
export type CetusWalletScanResult = {
	rawByPosition: Map<string, ChainEventLike[]>
	historyPartial: boolean
	/** Sender pagination cursor when page_cap truncated — resume next sync. */
	pageCursor?: { eventSeq: string; txDigest: string } | null
}

/** Wallets whose partial cache was already rescanned in this session. */
const healedWallets = new Set<string>()

export async function scanCetusWalletEvents(
	walletAddress: string,
): Promise<Map<string, ChainEventLike[]>> {
	const r = await scanCetusWalletEventsWithMeta(walletAddress)
	return r.rawByPosition
}

/** Wallet Cetus LP scan including completeness (never silent-empty on timeout/partial). */
export async function scanCetusWalletEventsWithMeta(
	walletAddress: string,
): Promise<CetusWalletScanResult> {
	try {
		return await _scanCetusWalletEventsInner(walletAddress)
	} catch (err) {
		console.error('[cetus-scan] FATAL ERROR in scanCetusWalletEvents:', err)
		return { rawByPosition: new Map(), historyPartial: true }
	}
}

async function _scanCetusWalletEventsInner(
	walletAddress: string,
): Promise<CetusWalletScanResult> {
	let walletNorm: string
	try {
		walletNorm = normalizeSuiAddress(walletAddress)
	} catch {
		walletNorm = walletAddress
	}

	// ── IDB warm-start ────────────────────────────────────────────────────
	const cached = await loadLpCacheEntry(walletNorm, 'cetus')
	 
	console.log('[cetus-scan] IDB cache:', cached ? `${cached.rows.length} rows` : 'null')

	let baseEvByPos: Map<string, ChainEventLike[]>
	let scanPages: number
	let cutoffTs: number

	// Poisoned empty+partial IDB must not force a warm delta that keeps closed=0.
	const cacheUsable =
		cached != null &&
		cached.rows.length > 0 &&
		!(cached.historyPartial === true && cached.rows.length === 0)
	if (cacheUsable) {
		baseEvByPos = rowsToEventMap(cached!.rows)
		scanPages = MAX_CETUS_DELTA_PAGES
		cutoffTs = cached!.lastEventTs - CETUS_DELTA_OVERLAP_SEC
	} else {
		baseEvByPos = new Map()
		scanPages = MAX_EVENT_PAGES
		cutoffTs = 0
	}

	// ── Scan chain: typed Sender+MoveEventType first (per-protocol, archive GraphQL) ──
	const newEvents: ChainEventLike[] = []
	const resumeCursor = loadCetusPageCursor(walletNorm)
	let cursor: { eventSeq: string; txDigest: string } | null | undefined = resumeCursor ?? undefined
	let hasMore = true
	let reachedCutoff = false
	let pagesScanned = 0
	/** Set to true if any page timed out — prevents saving empty results to IDB */
	let senderScanTimedOut = false
	/**
	 * A cache marked partial (one failed page long ago) used to stay partial for good: warm scans only
	 * look at recent events. Rescan the whole history once per session; a clean pass clears the mark.
	 */
	const healing = cacheUsable && cached?.historyPartial === true && resumeCursor == null && !healedWallets.has(walletNorm)
	if (healing) healedWallets.add(walletNorm)
	const warm = cached != null && !healing
	let historyPartial = healing ? false : cached?.historyPartial === true || resumeCursor != null
	if (resumeCursor) {
		console.log(
			`[cetus-scan] resuming Sender from saved page_cap cursor ${resumeCursor.txDigest.slice(0, 10)}…`,
		)
	}

	const PAGE_TIMEOUT_MS = 12_000

	let criticalTypedEmpty: boolean
	let windowComplete = false
	try {
		const typed = await querySenderAndMoveEventTypes(walletAddress, CETUS_TYPED_EVENT_PATHS, {
			maxPagesPerType: warm ? MAX_CETUS_DELTA_PAGES : Math.min(MAX_EVENT_PAGES, 40),
			pageSize: EVENTS_PER_PAGE,
			stopBeforeTsSec: warm ? cutoffTs : undefined,
		})
		if (typed.partial) historyPartial = true
		windowComplete = typed.via === 'sender'
		for (const ev of typed.events) {
			if (!isCetusLpEventType(ev.type)) continue
			newEvents.push(ev)
		}
		// A complete wallet window proves "no new events"; only per-type queries can miss a renamed type.
		criticalTypedEmpty = typed.via !== 'sender' && typed.emptyTypes.some(isCriticalEmptyTypedPath)
		pagesScanned = CETUS_TYPED_EVENT_PATHS.length
		console.log(
			`[cetus-scan] typed SenderAndMoveEventType: ${newEvents.length} Cetus LP events (partial=${typed.partial}, via=${typed.via}, warm=${warm})`,
		)
	} catch (e) {
		console.warn('[cetus-scan] typed scan failed — falling back to Sender-only', e)
		criticalTypedEmpty = true
	}

	// Fallback: wallet-wide Sender when all typed empty OR a critical V2 type returned 0
	// (do not wait for "all typed empty" — CollectFee alone must not skip RemoveLiquidityV2).
	const needSenderFallback =
		(newEvents.length === 0 && !windowComplete) || criticalTypedEmpty || resumeCursor != null
	if (needSenderFallback) {
		const fallbackPages = warm ? MAX_CETUS_DELTA_PAGES : scanPages
		let pageFailed = false
		const seenKeys = new Set(
			newEvents.map((ev) => `${ev.id?.txDigest ?? ''}|${ev.id?.eventSeq ?? '0'}|${ev.type}`),
		)
		for (let page = 0; page < fallbackPages && hasMore && !reachedCutoff; page++) {
			try {
				type QueryEventsPage = Awaited<ReturnType<typeof suiClient.queryEvents>>
				const pageCursor = cursor ?? undefined
				const r: QueryEventsPage = await Promise.race([
					suiClient.queryEvents({
						query: { Sender: walletAddress },
						cursor: pageCursor,
						limit: EVENTS_PER_PAGE,
						order: 'descending',
					}),
					new Promise<never>((_, rej) =>
						setTimeout(() => rej(new Error('queryEvents-page-timeout')), PAGE_TIMEOUT_MS),
					),
				])
				pagesScanned++
				for (const ev of r.data) {
					if (!isCetusLpEventType(ev.type)) continue
					const tsSec = ev.timestampMs != null ? parseInt(String(ev.timestampMs), 10) / 1000 : 0
					// A resumed scan walks older pages on purpose: the warm cutoff would stop it at once.
					if (warm && resumeCursor == null && tsSec < cutoffTs) {
						reachedCutoff = true
						break
					}
					const seq = ev.id?.eventSeq != null ? String(ev.id.eventSeq) : '0'
					const key = `${ev.id?.txDigest ?? ''}|${seq}|${ev.type}`
					if (seenKeys.has(key)) continue
					seenKeys.add(key)
					newEvents.push(ev as unknown as ChainEventLike)
				}
				hasMore = r.hasNextPage
				cursor = r.nextCursor ?? null
				if (page === fallbackPages - 1 && hasMore) historyPartial = true
			} catch (e) {
				if (String((e as Error)?.message).includes('timeout')) senderScanTimedOut = true
				historyPartial = true
				pageFailed = true
				break
			}
		}
		// The resumed scan reached the first transaction: the history is complete now.
		if (resumeCursor != null && !hasMore && !pageFailed) {
			historyPartial = false
			cursor = null
		}
		if (historyPartial && cursor?.eventSeq && cursor?.txDigest) {
			saveCetusPageCursor(walletNorm, { eventSeq: cursor.eventSeq, txDigest: cursor.txDigest })
		} else if (!historyPartial) {
			clearCetusPageCursor(walletNorm)
		}
		console.log(
			`[cetus-scan] Sender fallback: ${pagesScanned} pages, ${newEvents.length} Cetus LP events (criticalEmpty=${criticalTypedEmpty}, pageCap=${historyPartial && hasMore})`,
		)
	}

	// Nothing new on warm start — return cached map as-is (no IDB write needed).
	// If a page_cap resume cursor is pending, keep going so the next pages are fetched.
	if (newEvents.length === 0 && cacheUsable && !resumeCursor && !healing) {
		console.log(
			`[cetus-scan] Warm start: returning ${baseEvByPos.size} cached positions, keys:`,
			[...baseEvByPos.keys()].map((k) => k.slice(0, 16)),
		)
		return {
			rawByPosition: baseEvByPos,
			historyPartial: historyPartial || cached?.historyPartial === true,
			pageCursor: null,
		}
	}

	// ── Group new events by TX for position attribution ───────────────────
	const byTx = new Map<string, ChainEventLike[]>()
	for (const ev of newEvents) {
		const digest = ev.id.txDigest
		const arr = byTx.get(digest) ?? []
		arr.push(ev)
		byTx.set(digest, arr)
	}

	let skippedNoPid = 0
	// Merge new events into baseEvByPos (dedup by digest::eventSeq)
	for (const [, txEvs] of byTx.entries()) {
		const posIdsInTx = new Set<string>()
		for (const ev of txEvs) {
			if (!ev.parsedJson || typeof ev.parsedJson !== 'object') continue
			const pj = ev.parsedJson as Parsed
			const pid = readPositionFromEvent(pj)
			if (pid) posIdsInTx.add(pid)
			else {
				// Log the first unmatched event so we can see what field names it uses
				if (skippedNoPid === 0) {
					 
					console.log('[cetus-scan] Event with no position field, type:', ev.type, 'parsedJson keys:', Object.keys(pj))
				}
				skippedNoPid++
			}
		}

		if (posIdsInTx.size === 1) {
			const pid = [...posIdsInTx][0]!
			const arr = baseEvByPos.get(pid) ?? []
			const existingKeys = new Set(arr.map((e) => `${e.id.txDigest}::${e.id.eventSeq}`))
			for (const ev of txEvs) {
				const key = `${ev.id.txDigest}::${ev.id.eventSeq}`
				if (!existingKeys.has(key)) arr.push(ev)
			}
			baseEvByPos.set(pid, arr)
		} else if (posIdsInTx.size > 1) {
			// Multiple positions in one TX — attribute each event individually
			for (const ev of txEvs) {
				if (!ev.parsedJson || typeof ev.parsedJson !== 'object') continue
				const pj = ev.parsedJson as Parsed
				const pid = readPositionFromEvent(pj)
				if (!pid) continue
				const arr = baseEvByPos.get(pid) ?? []
				const key = `${ev.id.txDigest}::${ev.id.eventSeq}`
				if (!arr.some((e) => `${e.id.txDigest}::${e.id.eventSeq}` === key)) arr.push(ev)
				baseEvByPos.set(pid, arr)
			}
		}
		// posIdsInTx.size === 0: no position field found — skip
	}

	if (skippedNoPid > 0) {
		console.warn(`[cetus-scan] ${skippedNoPid} events skipped — no position field in parsedJson`)
	}

	// Empty result after typed/Sender stress → treat as incomplete (never pretend proven zero).
	if (baseEvByPos.size === 0 && (historyPartial || criticalTypedEmpty || senderScanTimedOut)) {
		historyPartial = true
	}

	console.log(
		`[cetus-scan] Result: ${baseEvByPos.size} positions attributed, partial=${historyPartial}, keys:`,
		[...baseEvByPos.keys()].map((k) => k.slice(0, 16)),
	)

	// ── Persist to IDB (fire-and-forget) ─────────────────────────────────
	// Skip save on timeout OR empty+partial — do not poison warm starts.
	if (!senderScanTimedOut && !(baseEvByPos.size === 0 && historyPartial)) {
		saveCetusSenderCache(walletNorm, baseEvByPos, historyPartial)
	}

	const pageCursor =
		historyPartial && cursor?.eventSeq && cursor?.txDigest
			? { eventSeq: cursor.eventSeq, txDigest: cursor.txDigest }
			: null
	if (pageCursor) saveCetusPageCursor(walletNorm, pageCursor)
	else if (!historyPartial) clearCetusPageCursor(walletNorm)

	return { rawByPosition: baseEvByPos, historyPartial, pageCursor }
}

// ---------------------------------------------------------------------------
// Per-position event scan (uses the wallet scan above, cached per session)
// ---------------------------------------------------------------------------

/** Session cache for meta-aware wallet scans. */
const _walletScanMetaCache = new Map<string, Promise<CetusWalletScanResult>>()

/** Same wallet scan as `scanCetusPositionEvents`, including the 5-minute session cache. */
export async function loadCetusWalletRawEvents(
	walletAddress: string,
): Promise<Map<string, ChainEventLike[]>> {
	const r = await loadCetusWalletScan(walletAddress)
	return r.rawByPosition
}

/** Wallet scan with historyPartial (preferred for closed discovery). */
export async function loadCetusWalletScan(
	walletAddress: string,
): Promise<CetusWalletScanResult> {
	let scanPromise = _walletScanMetaCache.get(walletAddress)
	if (!scanPromise) {
		scanPromise = scanCetusWalletEventsWithMeta(walletAddress)
		_walletScanMetaCache.set(walletAddress, scanPromise)
		setTimeout(() => _walletScanMetaCache.delete(walletAddress), 5 * 60 * 1000)
	}
	return scanPromise
}

export async function scanCetusPositionEvents(
	walletAddress: string,
	positionId: string,
	tokenADecimals: number,
	tokenBDecimals: number,
): Promise<PositionEvent[]> {
	let posNorm: string
	try {
		posNorm = normalizeSuiAddress(positionId)
	} catch {
		return []
	}

	const rawByPosition = await loadCetusWalletRawEvents(walletAddress)

	 
	console.log(`[cetus-scan] Looking up posNorm=${posNorm.slice(0, 16)}… map has ${rawByPosition.size} positions, hit=${rawByPosition.has(posNorm)}`)

	const rawEvs = rawByPosition.get(posNorm) ?? []
	if (rawEvs.length === 0) return []

	const events: PositionEvent[] = []
	const seen = new Set<string>()

	for (const ev of rawEvs) {
		const tsSec = ev.timestampMs ? parseInt(String(ev.timestampMs), 10) / 1000 : 0
		const txDigest = ev.id.txDigest
		for (const pe of parseCetusEvents(ev as RawEvent, txDigest, tsSec, posNorm, tokenADecimals, tokenBDecimals)) {
			if (seen.has(pe.id)) continue
			seen.add(pe.id)
			events.push(pe)
		}
	}

	await hydrateCetusRewardAmounts(events)
	events.sort((a, b) => a.timestamp - b.timestamp)
	return events
}

/**
 * Invalidate the wallet event caches for a given address.
 * Call this when the user clicks Refresh.
 */
export function invalidateCetusEventCache(walletAddress: string): void {
	_walletScanMetaCache.delete(walletAddress)
	_walletTxScanCache.delete(walletAddress)
}

// ---------------------------------------------------------------------------
// Deep GraphQL typed fallback (replaces gRPC FromAddress ListTransactions)
// ---------------------------------------------------------------------------

/**
 * Session-level cache: walletAddress → deep typed GraphQL scan promise.
 * Separate from _walletScanCache — uses more pages per Move type for old closed positions.
 */
const _walletTxScanCache = new Map<string, Promise<Map<string, RawEvent[]>>>()

/** Deeper typed pages than the primary Sender/typed wallet scan (GraphQL archive). */
const MAX_DEEP_TYPED_PAGES = 80

/**
 * Deep GraphQL typed scan of Cetus LP events for a wallet, grouped by position.
 * Avoids gRPC `ListTransactions` / FromAddress pruning (BELOW_EARLIEST_AVAILABLE).
 * Exported for closed-seed recovery when the primary Sender/typed window is empty.
 */
export async function scanCetusWalletDeepTyped(
	walletAddress: string,
): Promise<Map<string, RawEvent[]>> {
	const byPosition = new Map<string, RawEvent[]>()
	const t0 = Date.now()

	try {
		const typed = await querySenderAndMoveEventTypes(walletAddress, CETUS_TYPED_EVENT_PATHS, {
			maxPagesPerType: MAX_DEEP_TYPED_PAGES,
			pageSize: EVENTS_PER_PAGE,
			typeConcurrency: 3,
		})
		for (const ev of typed.events) {
			if (!isCetusLpEventType(ev.type)) continue
			if (!ev.parsedJson || typeof ev.parsedJson !== 'object') continue
			const pj = ev.parsedJson as Parsed
			const pid = readPositionFromEvent(pj)
			if (!pid) continue
			const enriched: RawEvent = {
				type: ev.type,
				parsedJson: ev.parsedJson,
				id: {
					eventSeq: ev.id?.eventSeq ?? '0',
					txDigest: ev.id?.txDigest ?? '',
				},
				timestampMs:
					ev.timestampMs != null ? String(ev.timestampMs) : undefined,
			}
			if (!byPosition.has(pid)) byPosition.set(pid, [])
			byPosition.get(pid)!.push(enriched)
		}
		console.log(
			`[cetus-deep-typed] GraphQL done: ${byPosition.size} positions, partial=${typed.partial}, ms=${Date.now() - t0}`,
		)
	} catch (e) {
		console.warn('[cetus-deep-typed] GraphQL scan failed', e)
	}

	return byPosition
}

/**
 * Returns Cetus LP events for one position via deep GraphQL typed wallet scan.
 * Fallback when the primary Sender/typed window missed opening events.
 * Cached per wallet for 5 minutes.
 */
export async function scanCetusPositionEventsByWalletTxs(
	walletAddress: string,
	positionId: string,
	tokenADecimals: number,
	tokenBDecimals: number,
): Promise<PositionEvent[]> {
	let posNorm: string
	try {
		posNorm = normalizeSuiAddress(positionId)
	} catch {
		return []
	}

	let scanPromise = _walletTxScanCache.get(walletAddress)
	if (!scanPromise) {
		scanPromise = scanCetusWalletDeepTyped(walletAddress)
		_walletTxScanCache.set(walletAddress, scanPromise)
		setTimeout(() => _walletTxScanCache.delete(walletAddress), 5 * 60 * 1000)
	}

	const byPosition = await scanPromise
	const rawEvs = byPosition.get(posNorm) ?? []
	if (rawEvs.length === 0) return []

	const events: PositionEvent[] = []
	const seen = new Set<string>()

	for (const ev of rawEvs) {
		const tsSec = ev.timestampMs ? parseInt(String(ev.timestampMs), 10) / 1000 : 0
		const txDigest = ev.id?.txDigest ?? ''
		for (const pe of parseCetusEvents(ev, txDigest, tsSec, posNorm, tokenADecimals, tokenBDecimals)) {
			if (seen.has(pe.id)) continue
			seen.add(pe.id)
			events.push(pe)
		}
	}

	await hydrateCetusRewardAmounts(events)
	events.sort((a, b) => a.timestamp - b.timestamp)
	return events
}
