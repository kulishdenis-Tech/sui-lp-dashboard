/**
 * Claimed Current Multiply liquidity-mining rewards.
 * Event: `{package}::liquidity_mining::RewardClaimedEvent`
 * Fields used: `obligation`, `reward_coin_type`, `reward_amount`.
 * Package: https://current-finance.gitbook.io/buildkit
 *
 * These coins leave the obligation and sit in the wallet. They are not part of
 * Net Value (collateral − debt).
 */
import { normalizeSuiAddress } from '@mysten/sui/utils'
import { suiClient } from '@/services/suiClient'
import { nodeEnv } from '@/utils/nodeEnv'

/**
 * Package that DEFINES the claim event type. Event types keep the original package id, not the latest
 * upgrade (`CURRENT_PROTOCOL_PKG` is the upgraded one, so a typed filter with it matches nothing).
 */
export const CURRENT_EVENT_PKG = '0xfe1d8929d13b00aaecd7642dec1c6d41cab82882a1b139efa46bf61dfd6380bf'

const CLAIM_STRUCT = '::liquidity_mining::RewardClaimedEvent'
const MAX_PAGES = 12
const PAGE_SIZE = 50

export interface RawRewardClaim {
	coinType: string
	amountRaw: string
	timestampMs: number | null
}

export interface ObligationClaims {
	events: RawRewardClaim[]
	/** Sum of raw amounts by coin type. */
	totals: Array<{ coinType: string; amountRaw: string }>
}

type EventLike = {
	type?: string
	parsedJson?: unknown
	timestampMs?: string | null
}

function normId(id: string): string {
	try {
		return normalizeSuiAddress(id)
	} catch {
		return id.trim().toLowerCase()
	}
}

function with0x(t: string): string {
	const s = t.trim()
	return s.startsWith('0x') || s.startsWith('0X') ? s : `0x${s}`
}

function asRecord(v: unknown): Record<string, unknown> | null {
	return v != null && typeof v === 'object' ? (v as Record<string, unknown>) : null
}

/**
 * Dollar value of one claim. Only a non-approximate historical quote counts.
 * A current-spot fallback is not the price at the claim.
 */
export function historicalClaimUsd(
	amount: number | null,
	quote: { usdPerToken: number | null; approximate: boolean } | null,
): number | null {
	if (amount == null || !Number.isFinite(amount)) return null
	if (quote == null || quote.approximate) return null
	const px = quote.usdPerToken
	if (px == null || !Number.isFinite(px) || !(px > 0)) return null
	return amount * px
}

/** Keep RewardClaimed events for one obligation. Other obligations in the same tx stay out. */
export function claimsForObligation(events: EventLike[], obligationId: string): ObligationClaims {
	const want = normId(obligationId)
	const eventsOut: RawRewardClaim[] = []
	const sums = new Map<string, bigint>()
	for (const event of events) {
		const type = event.type ?? ''
		if (!type.endsWith(CLAIM_STRUCT)) continue
		const json = asRecord(event.parsedJson)
		if (!json) continue
		const obligation = typeof json.obligation === 'string' ? json.obligation : ''
		if (!obligation || normId(obligation) !== want) continue
		const coin = typeof json.reward_coin_type === 'string' ? json.reward_coin_type : ''
		const raw = typeof json.reward_amount === 'string' ? json.reward_amount : ''
		if (!coin || !/^\d+$/.test(raw) || raw === '0') continue
		const coinType = with0x(coin)
		const ts = event.timestampMs != null && /^\d+$/.test(event.timestampMs) ? Number(event.timestampMs) : null
		eventsOut.push({ coinType, amountRaw: raw, timestampMs: Number.isFinite(ts) ? ts : null })
		const key = coinType.toLowerCase()
		sums.set(key, (sums.get(key) ?? 0n) + BigInt(raw))
	}
	const totals = [...sums.entries()].map(([key, raw]) => {
		const sample = eventsOut.find((row) => row.coinType.toLowerCase() === key)
		return { coinType: sample?.coinType ?? key, amountRaw: raw.toString() }
	})
	return { events: eventsOut, totals }
}

/**
 * Sender scan, newest first. One pass covers every Multiply obligation on the wallet.
 * Stops after 12 pages. `partial` means older claims may still exist.
 */
export async function readWalletRewardClaims(
	owner: string,
	obligationIds: string[],
): Promise<{ status: 'complete' | 'partial' | 'unavailable'; byObligation: Map<string, ObligationClaims> }> {
	const wanted = new Set(obligationIds.map(normId))
	const byObligation = new Map<string, ObligationClaims>()
	if (wanted.size === 0) return { status: 'complete', byObligation }
	let bucket = new Map<string, EventLike[]>()
	// Fast path: sender + claim event type filters server-side, so only claim events are paged.
	// If the package id is not the event's defining package the typed query returns nothing:
	// then fall back to the full sender scan below (never trust an empty typed result as "no claims").
	const typed = await typedWalletClaims(owner)
	for (const id of wanted) {
		const list = typed.byObligation.get(id)
		if (list?.length) bucket.set(id, list)
	}
	const useTyped = typed.scan.ok && bucket.size > 0
	if (!useTyped) bucket = new Map()
	if (nodeEnv.VITEST !== 'true' && nodeEnv.SUI_LP_ADVISOR_DEV_TIMING === '1') {
		console.log(`[current-multiply] claims scan path: ${useTyped ? 'typed' : 'full-sender-fallback'}`)
	}
	const scanned = useTyped ? typed.scan : await scanClaims({ Sender: owner }, wanted, bucket)
	if (!scanned.ok) {
		console.warn('[current-multiply] reward claim history unavailable', scanned.error)
		return { status: 'unavailable', byObligation }
	}
	for (const id of obligationIds) {
		const key = normId(id)
		byObligation.set(key, claimsForObligation(bucket.get(key) ?? [], id))
	}
	return { status: scanned.partial ? 'partial' : 'complete', byObligation }
}

type ScanOutcome = { ok: true; partial: boolean } | { ok: false; error: unknown; partial: boolean }

/** Claim events of every obligation the wallet owns. Lending and Multiply reads share one scan. */
const TYPED_TTL_MS = 20_000
const typedScans = new Map<string, { at: number; run: Promise<{ scan: ScanOutcome; byObligation: Map<string, EventLike[]> }> }>()

export function clearRewardClaimCache(): void {
	typedScans.clear()
	lastLendingClaims.clear()
}

function typedWalletClaims(owner: string): Promise<{ scan: ScanOutcome; byObligation: Map<string, EventLike[]> }> {
	const key = normId(owner)
	const hit = typedScans.get(key)
	if (hit && Date.now() - hit.at < TYPED_TTL_MS) return hit.run
	const run = (async () => {
		const byObligation = new Map<string, EventLike[]>()
		const scan = await scanClaims(
			{ SenderAndMoveEventType: { sender: owner, type: `${CURRENT_EVENT_PKG}${CLAIM_STRUCT}` } },
			null,
			byObligation,
		)
		if (!scan.ok) typedScans.delete(key)
		return { scan, byObligation }
	})()
	typedScans.set(key, { at: Date.now(), run })
	return run
}

const lastLendingClaims = new Map<string, RawRewardClaim[]>()

/**
 * Rewards claimed by the wallet's lending obligations only. Current's history API sums a whole
 * transaction, so a claim made together with a Multiply vault also carried the vault's rewards, and the
 * same dollars were counted once under Vault and once more under Lending.
 * Null: the chain could not be read and there is no earlier answer.
 */
export async function readLendingRewardClaims(owner: string, obligationIds: readonly string[]): Promise<RawRewardClaim[] | null> {
	const key = `${normId(owner)}|${obligationIds.map(normId).sort().join(',')}`
	const { scan, byObligation } = await typedWalletClaims(owner)
	if (!scan.ok || scan.partial || byObligation.size === 0) return lastLendingClaims.get(key) ?? null
	const claims = obligationIds.flatMap((id) => claimsForObligation(byObligation.get(normId(id)) ?? [], id).events)
	lastLendingClaims.set(key, claims)
	return claims
}

async function scanClaims(
	query: Record<string, unknown>,
	wanted: Set<string> | null,
	bucket: Map<string, EventLike[]>,
): Promise<ScanOutcome> {
	// GraphQL pages use an opaque string. The client type still says EventId.
	let cursor: string | undefined
	let partial = false
	try {
		for (let page = 0; page < MAX_PAGES; page++) {
			const res = await suiClient.queryEvents({
				query: query as never,
				cursor: cursor as unknown as { txDigest: string; eventSeq: string } | undefined,
				limit: PAGE_SIZE,
				order: 'descending',
			})
			for (const event of res.data) {
				const json = asRecord(event.parsedJson)
				const obligation = typeof json?.obligation === 'string' ? normId(json.obligation) : ''
				if (!obligation || (wanted && !wanted.has(obligation))) continue
				const list = bucket.get(obligation) ?? []
				list.push({
					type: event.type,
					parsedJson: event.parsedJson,
					timestampMs: event.timestampMs,
				})
				bucket.set(obligation, list)
			}
			const next = res.nextCursor as unknown as string | null | undefined
			if (!res.hasNextPage || !next) {
				partial = false
				break
			}
			cursor = next
			partial = page === MAX_PAGES - 1
		}
	} catch (error) {
		return { ok: false, error, partial }
	}
	return { ok: true, partial }
}
