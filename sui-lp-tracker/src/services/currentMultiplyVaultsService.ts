/**
 * Current Finance Multiply vaults → Vaults tab (read-only).
 *
 * Positions: GET https://api.current.finance/multiply/getLeverageObligationByAddress/{address}
 * Vault meta / APR: GET /multiply/getMultiplyList
 * Live supply/borrow: JSON-RPC devInspect
 *   `obligation_query::get_obligation_overview` + `market_query::get_asset_market_rates`
 * Claimable rewards + LM APR: on-chain liquidity miner
 *   (same as Current SDK `calculateClaimableRewards` / mining APR used on Lend).
 *
 * Economics (official FAQ / Multiply docs):
 *   Net Value = Total Supply − Total Borrow
 *   Net APR on equity = (supply income − borrow cost + LM incentives) / equity
 *   Multiply list supplyAPR/borrowAPR are interest fractions (not %); LM is separate.
 *
 * Docs: https://current-finance.gitbook.io/buildkit
 * FAQ: https://current-finance.gitbook.io/current/faq
 * SDK: https://github.com/current-finance/current-sdk
 */
import type { OpenPosition } from '@/types'
import type { CurrentMultiplyClaimEvent, CurrentMultiplyPosition } from '@/types/currentMultiply'
import { suiClient } from '@/services/suiClient'
import {
	currentMarketListMeta,
	fetchAllMarketRows,
	readClaimableMining,
	readMiningRewardApr,
} from '@/services/currentService'
import { extFetchUrl } from '@/utils/externalFetchUrl'
import {
	currentMultiplyAppUrl,
	humanFromRawBigint,
	mergeMultiplyCompleteness,
	multiplyEquityUsd,
	multiplyMultiplier,
	multiplyNetAprBreakdown,
	multiplyRiskFromSpot,
	parseRawIntegerAmount,
} from '@/utils/currentMultiplyVault'
import { advisorWalletCacheKey } from '@/services/server/advisorWalletCacheKey'
import { historicalClaimUsd, readWalletRewardClaims, type ObligationClaims } from '@/services/currentMultiplyClaims'
import { getUsdPerTokenAtTimestamp } from '@/services/priceService'
import type { CurrentMarketRow } from '@/services/currentService'
import { mapPool } from '@/utils/concurrency'
import { normalizeSuiAddress } from '@mysten/sui/utils'
import { Transaction } from '@mysten/sui/transactions'
import { bcs } from '@mysten/sui/bcs'
import { nodeEnv } from '@/utils/nodeEnv'

const API = 'https://api.current.finance'
/** Official SDK `NetworkConfig.protocolPackageId` (mainnet). */
const PROTOCOL_PKG = '0x45bae0425e9098ce5cba3d3fa2836220ad24c9f88aa0dffffb5a52b49319fc70'
const DECIMAL_SCALE = 10n ** 18n

/** Official SDK market object ids (mainnet). */
const MARKET_OBJECT_BY_TYPE: Record<string, string> = {
	'fe1d8929d13b00aaecd7642dec1c6d41cab82882a1b139efa46bf61dfd6380bf::market_type::MainMarket':
		'0x41f3d76aee8b20e53f7d0d395fdc09e241e683c7bc5d0f69674b545ee42549df',
	'fe1d8929d13b00aaecd7642dec1c6d41cab82882a1b139efa46bf61dfd6380bf::market_type::EmberMarket':
		'0x8e85c433f791685c65fa66923110b8385e13f955daf8792ef805ce2d47139bbc',
	'fe1d8929d13b00aaecd7642dec1c6d41cab82882a1b139efa46bf61dfd6380bf::market_type::AltCoinMarket':
		'0x6f5230c346e27132b8d4d92cb3f4f9c7f4e736d5c32b8f0a2b063c97e67d78f7',
	'fe1d8929d13b00aaecd7642dec1c6d41cab82882a1b139efa46bf61dfd6380bf::market_type::EthenaMarket':
		'0xeeef7e9abe201e16c3ca6417b91fa49bec28edcb077eb2fd4a1f126c251e6899',
	'fe1d8929d13b00aaecd7642dec1c6d41cab82882a1b139efa46bf61dfd6380bf::market_type::MatrixGoldMarket':
		'0xafe28c816d322a56bdab27b90d4b5e882a0a34ee2d9f02c6a07402a2b69be900',
}

const decimalSchema = bcs.struct('Decimal', { value: bcs.u256() })
const overviewSchema = bcs.struct('ObligationDetail', {
	emode_group_id: bcs.u8(),
	borrows: bcs.vector(
		bcs.struct('ObligationBorrow', {
			asset: bcs.string(),
			borrow_index: decimalSchema,
			debt: decimalSchema,
		}),
	),
	deposits: bcs.vector(
		bcs.struct('ObligationDeposit', {
			asset: bcs.string(),
			ctoken_amount: bcs.u64(),
		}),
	),
})

type TokenInfo = {
	address?: string
	symbol?: string
	decimals?: string | number
	price?: string
	icon?: string | null
}

type MultiplyVaultRow = {
	id?: number
	strategy?: string
	borrower?: string
	fromMarket?: string
	emodeGroup?: number
	supplyAPR?: number
	borrowAPR?: number
	apy?: number
	liqLTV?: number
	maxLTV?: number
	multiplier?: number
	tokenInfo0?: TokenInfo
	tokenInfo1?: TokenInfo
}

type LeverageObligationRow = {
	id?: number
	market?: string
	lendingObligationId?: string
	leverageOwnerCap?: string
	emodeGroup?: number
	fromMarket?: string
	collateralToken?: string
	debtToken?: string
	collateralAmount?: number | string
	debtAmount?: number | string
	leverage?: number | string
	initialNetValue?: string
	positionState?: boolean
	updateTime?: number
	collateralPrice?: number
}

function with0x(t: string): string {
	const s = t.trim()
	return s.startsWith('0x') || s.startsWith('0X') ? s : `0x${s}`
}

function typeKey(t: string): string {
	return t.trim().replace(/^0x/i, '').toLowerCase()
}

function marketTypeKey(t: string): string {
	return typeKey(t)
}

async function getJson<T>(path: string): Promise<T> {
	const res = await fetch(extFetchUrl(`${API}${path}`), { signal: AbortSignal.timeout(20_000) })
	if (!res.ok) throw new Error(`Current Multiply API ${res.status} ${path}`)
	const json = (await res.json()) as { code?: number; data?: T; message?: string }
	if (json.code != null && json.code !== 0) {
		throw new Error(`Current Multiply API ${json.message ?? json.code} ${path}`)
	}
	return json.data as T
}

let multiplyListCache: { ts: number; rows: MultiplyVaultRow[] } | null = null

const multiplyInFlight = new Map<string, Promise<OpenPosition[]>>()
const multiplyCacheByWallet = new Map<string, { rows: OpenPosition[]; savedAtMs: number }>()

export function _resetMultiplyReadStateForTests(): void {
	multiplyInFlight.clear()
	multiplyCacheByWallet.clear()
	multiplyListCache = null
}

/** @internal Seed STALE fallback cache for a single wallet (tests). */
export function _seedMultiplyCacheForTests(
	walletAddress: string,
	rows: OpenPosition[],
	savedAtMs: number,
): void {
	multiplyCacheByWallet.set(advisorWalletCacheKey(walletAddress), { rows, savedAtMs })
}

function stampMultiplyStale(positions: OpenPosition[], savedAtMs: number): OpenPosition[] {
	return positions.map((p) => ({
		...p,
		readStale: true,
		lastSuccessAtMs: savedAtMs,
		currentMultiply: p.currentMultiply
			? { ...p.currentMultiply, readStale: true, completeness: 'partial' as const }
			: p.currentMultiply,
	}))
}

async function fetchMultiplyList(): Promise<{ rows: MultiplyVaultRow[]; receivedAtMs: number; cacheAgeMs: number }> {
	const now = Date.now()
	if (!multiplyListCache || now - multiplyListCache.ts >= 60_000) {
		const rows = await getJson<MultiplyVaultRow[]>('/multiply/getMultiplyList')
		multiplyListCache = { ts: now, rows: rows ?? [] }
	}
	return {
		rows: multiplyListCache.rows,
		receivedAtMs: multiplyListCache.ts,
		cacheAgeMs: now - multiplyListCache.ts,
	}
}

function matchVault(
	list: MultiplyVaultRow[],
	marketType: string,
	emode: number,
	collateral: string,
	debt: string,
): MultiplyVaultRow | undefined {
	const marketName = (marketTypeKey(marketType).split('::').pop() ?? '').toLowerCase()
	const cKey = typeKey(collateral)
	const dKey = typeKey(debt)
	return list.find((v) => {
		if ((v.emodeGroup ?? -1) !== emode) return false
		if (typeKey(v.strategy ?? '') !== cKey || typeKey(v.borrower ?? '') !== dKey) return false
		const from = (v.fromMarket ?? '').toLowerCase()
		if (from && marketName && from !== marketName) return false
		return true
	})
}

function coinRaw(scaled: bigint, scale = DECIMAL_SCALE): bigint {
	if (scale === 0n) return 0n
	return scaled / scale
}

async function inspectOverview(marketType: string, marketId: string, obligationId: string, sender: string) {
	const tx = new Transaction()
	tx.moveCall({
		target: `${PROTOCOL_PKG}::obligation_query::get_obligation_overview`,
		typeArguments: [with0x(marketType)],
		arguments: [tx.object(marketId), tx.pure.id(obligationId)],
	})
	const res = await suiClient.devInspectTransactionBlock({ sender, transactionBlock: tx })
	if (res.error) throw new Error(`Current Multiply overview: ${res.error}`)
	const raw = res.results?.[0]?.returnValues?.[0]?.[0]
	if (!raw) throw new Error('Current Multiply overview: empty return')
	return overviewSchema.parse(Uint8Array.from(raw))
}

async function inspectRates(
	marketType: string,
	marketId: string,
	assets: string[],
	sender: string,
): Promise<Map<string, { exchange: bigint; borrowIndex: bigint }>> {
	const out = new Map<string, { exchange: bigint; borrowIndex: bigint }>()
	if (assets.length === 0) return out
	const tx = new Transaction()
	for (const asset of assets) {
		tx.moveCall({
			target: `${PROTOCOL_PKG}::market_query::get_asset_market_rates`,
			typeArguments: [with0x(marketType)],
			arguments: [tx.object(marketId), tx.pure.string(asset.replace(/^0x/i, '')), tx.object('0x6')],
		})
	}
	const res = await suiClient.devInspectTransactionBlock({ sender, transactionBlock: tx })
	if (res.error) throw new Error(`Current Multiply rates: ${res.error}`)
	const vec = bcs.vector(decimalSchema)
	for (let i = 0; i < assets.length; i++) {
		const raw = res.results?.[i]?.returnValues?.[0]?.[0]
		if (!raw) continue
		const parsed = vec.parse(Uint8Array.from(raw))
		out.set(typeKey(assets[i]!), {
			exchange: BigInt(parsed[0]?.value ?? 0),
			borrowIndex: BigInt(parsed[1]?.value ?? 0),
		})
	}
	return out
}

async function resolveMarketObjectId(marketType: string, obligationId: string): Promise<string | null> {
	const key = marketTypeKey(marketType)
	for (const [k, id] of Object.entries(MARKET_OBJECT_BY_TYPE)) {
		if (marketTypeKey(k) === key) return id
	}
	const obj = await suiClient.getObject({ id: obligationId, options: { showContent: true } })
	const content = obj.data?.content as { fields?: { lending_market_id?: string } } | undefined
	const id = content?.fields?.lending_market_id
	return typeof id === 'string' && id.startsWith('0x') ? id : null
}

function readDecimals(info: TokenInfo | undefined): number | null {
	if (info?.decimals == null || info.decimals === '') return null
	const d = Number(info.decimals)
	return Number.isFinite(d) && d >= 0 && d <= 18 ? d : null
}

function readPrice(info: TokenInfo | undefined): number | null {
	if (info?.price == null || info.price === '') return null
	const p = Number(info.price)
	return Number.isFinite(p) && p > 0 ? p : null
}

function finiteOrNull(n: number | null | undefined): number | null {
	return n != null && Number.isFinite(n) ? n : null
}

function claimCoinMeta(
	rows: CurrentMarketRow[],
	coinType: string,
): { symbol: string; decimals: number | null } {
	const key = typeKey(coinType)
	const row = rows.find((item) => typeKey(item.token ?? '') === key)
	const symbol = row?.tokenInfo?.symbol ?? coinType.split('::').pop() ?? '?'
	const decimals = readDecimals(row?.tokenInfo) ?? (key === '2::sui::sui' ? 9 : null)
	return { symbol, decimals }
}

/** Claimed rewards of one obligation, each priced at its claim. Shared with the Earn vaults. */
export async function buildClaimedRewards(
	bag: ObligationClaims | undefined,
	scan: 'complete' | 'partial' | 'unavailable',
	rows: CurrentMarketRow[],
): Promise<{
	events: CurrentMultiplyClaimEvent[]
	usd: number | null
	status: CurrentMultiplyPosition['claimedStatus']
}> {
	if (scan === 'unavailable') return { events: [], usd: null, status: 'unavailable' }
	const rawEvents = bag?.events ?? []
	if (rawEvents.length === 0) {
		return scan === 'partial'
			? { events: [], usd: null, status: 'partial' }
			: { events: [], usd: 0, status: 'empty' }
	}
	const quoteByKey = new Map<string, { usdPerToken: number | null; approximate: boolean } | null>()
	// One quote per (coin, hour): the price cache is hour-bucketed anyway, so every event in the same
	// hour shares the result. A wallet with dozens of claims then needs a handful of lookups, not one per event.
	const bucketOf = (coinType: string, sec: number) => `${typeKey(coinType)}:${Math.floor(sec / 3600)}`
	const wanted = new Map<string, { symbol: string; coinType: string; sec: number }>()
	for (const event of rawEvents) {
		if (event.timestampMs == null) continue
		const sec = Math.floor(event.timestampMs / 1000)
		const b = bucketOf(event.coinType, sec)
		if (wanted.has(b)) continue
		wanted.set(b, { symbol: claimCoinMeta(rows, event.coinType).symbol, coinType: event.coinType, sec })
	}
	const bucketQuotes = new Map<string, { usdPerToken: number | null; approximate: boolean } | null>()
	await mapPool([...wanted.entries()], 2, async ([b, w]) => {
		const cached = histQuoteCache.get(b)
		if (cached) {
			bucketQuotes.set(b, cached)
			return
		}
		// A coin with no historical source (cascade of OKX/Gecko misses) would otherwise redo the whole cascade on
		// every refresh; remember the miss for a few minutes.
		const missAt = histQuoteMiss.get(b)
		if (missAt != null && Date.now() - missAt < HIST_MISS_TTL_MS) {
			bucketQuotes.set(b, null)
			return
		}
		const t0 = Date.now()
		const quote = await getUsdPerTokenAtTimestamp(w.symbol, w.coinType, w.sec).catch(() => null)
		if (multiplyTiming()) {
			console.log(`[current-multiply] quote ${w.symbol} @${w.sec}: ${quote?.source ?? 'none'} ${Date.now() - t0}ms`)
		}
		if (quote && quote.usdPerToken != null) histQuoteCache.set(b, quote)
		else histQuoteMiss.set(b, Date.now())
		bucketQuotes.set(b, quote)
	})
	if (multiplyTiming()) console.log(`[current-multiply] quote buckets: ${wanted.size} for ${rawEvents.length} events`)
	for (const event of rawEvents) {
		if (event.timestampMs == null) continue
		const sec = Math.floor(event.timestampMs / 1000)
		quoteByKey.set(`${typeKey(event.coinType)}:${sec}`, bucketQuotes.get(bucketOf(event.coinType, sec)) ?? null)
	}
	const events: CurrentMultiplyClaimEvent[] = rawEvents.map((event) => {
		const meta = claimCoinMeta(rows, event.coinType)
		const amount = meta.decimals != null ? humanFromRawBigint(BigInt(event.amountRaw), meta.decimals) : null
		const sec = event.timestampMs != null ? Math.floor(event.timestampMs / 1000) : null
		const quote = sec != null ? quoteByKey.get(`${typeKey(event.coinType)}:${sec}`) ?? null : null
		return {
			symbol: meta.symbol,
			coinType: event.coinType,
			amountRaw: event.amountRaw,
			decimals: meta.decimals,
			amount,
			amountUsd: historicalClaimUsd(amount, quote),
			timestampMs: event.timestampMs,
		}
	})
	const priced = events.every((event) => event.amountUsd != null)
	const usd = priced ? events.reduce((sum, event) => sum + (event.amountUsd ?? 0), 0) : null
	return { events, usd, status: scan === 'partial' || !priced ? 'partial' : 'complete' }
}

/**
 * Live Multiply positions for Vaults.
 * Equity = collateral USD − debt USD. Claimable rewards are still in the obligation.
 * Claimed rewards are history: they already sit in the wallet and are not added to equity.
 */
export async function getCurrentMultiplyVaultPositions(
	walletAddress: string,
	_opts?: { forceRefreshPrices?: boolean },
): Promise<OpenPosition[]> {
	const key = advisorWalletCacheKey(walletAddress)
	const prev = multiplyInFlight.get(key)
	if (prev) return prev

	const work = loadCurrentMultiplyVaultPositionsOnce(walletAddress, _opts)
		.then((rows) => {
			multiplyCacheByWallet.set(key, { rows, savedAtMs: Date.now() })
			return rows
		})
		.catch((e) => {
			const cached = multiplyCacheByWallet.get(key)
			if (cached?.rows.length) {
				console.warn('[current-multiply] refresh failed, serving cached STALE', e)
				return stampMultiplyStale(cached.rows, cached.savedAtMs)
			}
			throw e
		})
		.finally(() => {
			if (multiplyInFlight.get(key) === work) multiplyInFlight.delete(key)
		})

	multiplyInFlight.set(key, work)
	return work
}

/**
 * Claim history is append-only and the sender scan pages through up to 12 pages of events (~16 s),
 * so reuse a recent result. A forced refresh (e.g. right after claiming) bypasses it.
 */
const CLAIMS_TTL_MS = 10 * 60_000
type ClaimScan = Awaited<ReturnType<typeof readWalletRewardClaims>>
const claimsCache = new Map<string, { at: number; value: ClaimScan }>()
const claimsInFlight = new Map<string, Promise<ClaimScan>>()
function readClaimsCached(wallet: string, obligationIds: string[], force: boolean): Promise<ClaimScan> {
	const key = `${advisorWalletCacheKey(wallet)}:${[...obligationIds].sort().join(',')}`
	const hit = claimsCache.get(key)
	if (!force && hit && Date.now() - hit.at < CLAIMS_TTL_MS) return Promise.resolve(hit.value)
	const running = claimsInFlight.get(key)
	if (running) return running
	const p = readWalletRewardClaims(wallet, obligationIds)
		.then((value) => {
			if (value.status !== 'unavailable') claimsCache.set(key, { at: Date.now(), value })
			return value
		})
		.finally(() => claimsInFlight.delete(key))
	claimsInFlight.set(key, p)
	return p
}

/** Historical USD quote per (coin, second): immutable, so cache successes for the process lifetime. */
type HistQuote = Awaited<ReturnType<typeof getUsdPerTokenAtTimestamp>>
const histQuoteCache = new Map<string, HistQuote>()
const histQuoteMiss = new Map<string, number>()
const HIST_MISS_TTL_MS = 5 * 60_000

const multiplyTiming = () =>
	nodeEnv.VITEST !== 'true' && nodeEnv.SUI_LP_ADVISOR_DEV_TIMING === '1'
async function mt<T>(label: string, fn: () => Promise<T>): Promise<T> {
	if (!multiplyTiming()) return fn()
	const t0 = Date.now()
	try {
		return await fn()
	} finally {
		console.log(`[current-multiply] ${label}: ${Date.now() - t0}ms`)
	}
}

async function loadCurrentMultiplyVaultPositionsOnce(
	walletAddress: string,
	_opts?: { forceRefreshPrices?: boolean },
): Promise<OpenPosition[]> {
	const rows = await mt('api-obligations', () =>
		getJson<LeverageObligationRow[]>(`/multiply/getLeverageObligationByAddress/${walletAddress}`),
	)
	const apiReceivedAtMs = Date.now()
	const active = (rows ?? []).filter(
		(r) => r.lendingObligationId && r.collateralToken && r.debtToken && r.positionState !== false,
	)
	if (active.length === 0) return []

	const claimScan = mt('claim-events-scan', () =>
		readClaimsCached(
			walletAddress,
			active.map((r) => r.lendingObligationId!),
			_opts?.forceRefreshPrices === true,
		),
	)
	const vaultMeta = await mt('multiply-list', () => fetchMultiplyList()).catch(() => ({
		rows: [] as MultiplyVaultRow[],
		receivedAtMs: Date.now(),
		cacheAgeMs: 0,
	}))
	const vaultList = vaultMeta.rows
	const marketRows = await mt('market-rows', () => fetchAllMarketRows()).catch(() => [])
	const marketMeta = currentMarketListMeta()
	const claims = await claimScan
	// Rows are independent (own market/obligation reads): run them concurrently instead of one after another.
	const built = await Promise.all(active.map(async (row): Promise<OpenPosition> => {
		const obligationId = row.lendingObligationId!
		const marketType = with0x(row.market ?? '')
		const collateralType = with0x(row.collateralToken!)
		const debtType = with0x(row.debtToken!)
		const emode = Number(row.emodeGroup ?? 0)
		const vault = matchVault(vaultList, marketType, emode, collateralType, debtType)
		const supplyMeta = vault?.tokenInfo0
		const borrowMeta = vault?.tokenInfo1

		const supplyDec = readDecimals(supplyMeta)
		const borrowDec = readDecimals(borrowMeta)
		const pxSupply = readPrice(supplyMeta)
		const pxBorrow = readPrice(borrowMeta)

		const apiCollRaw = parseRawIntegerAmount(row.collateralAmount)
		const apiDebtRaw = parseRawIntegerAmount(row.debtAmount)

		let supplyRaw = apiCollRaw
		let borrowRaw = apiDebtRaw
		let depositExchange = DECIMAL_SCALE
		let source: CurrentMultiplyPosition['source'] = 'api_amounts'
		let chainAmountsReadAtMs: number | null = null
		let rewardsReadAtMs: number | null = null
		const completenessFlags: Array<CurrentMultiplyPosition['completeness'] | null> = []

		const marketId = await mt('resolve-market', () => resolveMarketObjectId(marketType, obligationId)).catch(() => null)
		if (marketId) {
			try {
				const overview = await mt('inspect-overview', () => inspectOverview(marketType, marketId, obligationId, walletAddress))
				const assets = [
					...overview.deposits.map((d) => d.asset),
					...overview.borrows.map((b) => b.asset),
				]
				const rates = await mt('inspect-rates', () => inspectRates(marketType, marketId, assets, walletAddress))
				const dep = overview.deposits.find((d) => typeKey(d.asset) === typeKey(collateralType))
				const bor = overview.borrows.find((b) => typeKey(b.asset) === typeKey(debtType))
				if (dep) {
					depositExchange = rates.get(typeKey(dep.asset))?.exchange ?? DECIMAL_SCALE
					supplyRaw = coinRaw(BigInt(dep.ctoken_amount) * depositExchange)
				}
				if (bor) {
					const borrowMarketIndex = rates.get(typeKey(bor.asset))?.borrowIndex ?? DECIMAL_SCALE
					const stored = BigInt(bor.borrow_index.value)
					const debt = BigInt(bor.debt.value)
					const scaled = stored > 0n ? (debt * borrowMarketIndex) / stored : debt
					borrowRaw = coinRaw(scaled)
				}
				source = apiCollRaw != null || apiDebtRaw != null ? 'mixed' : 'on_chain_overview'
				chainAmountsReadAtMs = Date.now()
			} catch (err) {
				console.warn('[current-multiply] on-chain overview fallback to API amounts', obligationId, err)
				completenessFlags.push('partial_api_fallback')
				source = 'api_amounts'
			}
		} else {
			completenessFlags.push('partial_api_fallback')
		}

		if (supplyDec == null) completenessFlags.push('partial_missing_decimals')
		if (borrowDec == null) completenessFlags.push('partial_missing_decimals')
		if (pxSupply == null || pxBorrow == null) completenessFlags.push('partial_missing_prices')

		const supplyHuman =
			supplyRaw != null && supplyDec != null ? humanFromRawBigint(supplyRaw, supplyDec) : null
		const borrowHuman =
			borrowRaw != null && borrowDec != null ? humanFromRawBigint(borrowRaw, borrowDec) : null

		const supplyUsd =
			supplyHuman != null && pxSupply != null ? supplyHuman * pxSupply : null
		const borrowUsd =
			borrowHuman != null && pxBorrow != null ? borrowHuman * pxBorrow : null
		const equityUsd = multiplyEquityUsd(supplyUsd, borrowUsd)
		const multiplier = multiplyMultiplier(supplyUsd, equityUsd)

		const baseSupplyApr = finiteOrNull(vault?.supplyAPR ?? null)
		const baseBorrowApr = finiteOrNull(vault?.borrowAPR ?? null)
		if (baseSupplyApr == null || baseBorrowApr == null) completenessFlags.push('partial_missing_rates')

		let depositRewardApr: number | null = null
		let borrowRewardApr: number | null = null
		let claimableRewards: CurrentMultiplyPosition['claimableRewards'] = []
		let claimableRewardsUsd: number | null = null
		let rewardsStatus: CurrentMultiplyPosition['rewardsStatus'] = 'unavailable'
		let pendingStakeRewards: NonNullable<OpenPosition['cetusVault']>['pendingStakeRewards']

		if (marketId && supplyDec != null && borrowDec != null && pxSupply != null && pxBorrow != null) {
			const [depMining, borMining, mined] = await mt('mining+claimable', () => Promise.all([
				readMiningRewardApr(marketId, 'deposit', collateralType, depositExchange, supplyDec, pxSupply, marketRows),
				readMiningRewardApr(marketId, 'borrow', debtType, DECIMAL_SCALE, borrowDec, pxBorrow, marketRows),
				readClaimableMining(marketId, obligationId, [collateralType], [debtType], marketRows),
			]))
			rewardsReadAtMs = Math.max(depMining.readAtMs, borMining.readAtMs, mined.readAtMs)
			const knownApr = (read: { status: string; apr: number | null }) =>
				read.status === 'complete' || read.status === 'empty' ? (read.apr ?? 0) : null
			depositRewardApr = knownApr(depMining)
			borrowRewardApr = knownApr(borMining)
			if (depositRewardApr == null || borrowRewardApr == null) completenessFlags.push('partial_missing_rewards')

			rewardsStatus = mined.status
			claimableRewards = mined.rows.map((r) => ({
				symbol: r.symbol,
				coinType: r.coinType,
				amountRaw: r.amountRaw,
				decimals: r.decimals,
				amount: r.amount,
				amountUsd: r.valueUSD,
			}))
			if (mined.status === 'empty') claimableRewardsUsd = 0
			else if ((mined.status === 'complete' || mined.status === 'partial') && claimableRewards.every((r) => r.amountUsd != null) && claimableRewards.length > 0) {
				claimableRewardsUsd = claimableRewards.reduce((s, r) => s + (r.amountUsd ?? 0), 0)
			} else if (mined.status === 'complete' && claimableRewards.length === 0) {
				rewardsStatus = 'empty'
				claimableRewardsUsd = 0
			} else {
				claimableRewardsUsd = null
			}
			if (mined.status === 'partial' || mined.status === 'unavailable') {
				completenessFlags.push('partial_missing_rewards')
			}
			pendingStakeRewards = claimableRewards
				.filter((r) => r.amount != null && r.amountUsd != null)
				.map((r) => ({
					symbol: r.symbol,
					coinType: r.coinType,
					amount: r.amount ?? 0,
					amountUSD: r.amountUsd ?? 0,
				}))
		} else {
			completenessFlags.push('partial_missing_rewards')
		}

		let claimKey = obligationId
		try {
			claimKey = normalizeSuiAddress(obligationId)
		} catch {
			/* keep the id the API returned */
		}
		const claimed = await mt('claimed-rewards', () =>
			buildClaimedRewards(claims.byObligation.get(claimKey), claims.status, marketRows),
		)

		const apr = multiplyNetAprBreakdown({
			collateralUsd: supplyUsd,
			debtUsd: borrowUsd,
			equityUsd,
			baseSupplyApr,
			baseBorrowApr,
			depositIncentiveApr: depositRewardApr,
			borrowIncentiveApr: borrowRewardApr,
			ratesSource: baseSupplyApr != null && baseBorrowApr != null ? 'multiply_list' : 'unavailable',
		})

		const liqLtv = finiteOrNull(vault?.liqLTV ?? null)
		const maxLtv = finiteOrNull(vault?.maxLTV ?? null)
		const risk = multiplyRiskFromSpot({
			collateralAmount: supplyHuman,
			debtAmount: borrowHuman,
			collateralUsd: supplyUsd,
			debtUsd: borrowUsd,
			liquidationLtv: liqLtv,
			maxLtv,
		})

		const tokenA = supplyMeta?.symbol ?? collateralType.split('::').pop() ?? 'SUPPLY'
		const tokenB = borrowMeta?.symbol ?? debtType.split('::').pop() ?? 'DEBT'
		const fromMarket = row.fromMarket ?? vault?.fromMarket ?? null
		const initialNet = finiteOrNull(row.initialNetValue != null ? Number(row.initialNetValue) : null)
		const lastUpdate =
			row.updateTime != null && Number.isFinite(row.updateTime) && row.updateTime > 0
				? row.updateTime
				: null

		if (apr.coverage !== 'complete') completenessFlags.push('partial')
		const completeness = mergeMultiplyCompleteness(completenessFlags)
		const requestFinishedAtMs = Date.now()

		const currentMultiply: CurrentMultiplyPosition = {
			kind: 'current_multiply',
			obligationId,
			leverageOwnerCapId: row.leverageOwnerCap ?? null,
			marketType,
			marketObjectId: marketId,
			emodeGroup: Number.isFinite(emode) ? emode : null,
			fromMarket,
			collateral: {
				coinType: collateralType,
				symbol: tokenA,
				amountRaw: supplyRaw != null ? supplyRaw.toString() : '',
				decimals: supplyDec,
				amount: supplyHuman,
				priceUsd: pxSupply,
				valueUsd: supplyUsd,
				iconUrl: supplyMeta?.icon ?? null,
				priceSource: pxSupply != null ? 'multiply_list' : 'unavailable',
			},
			debt: {
				coinType: debtType,
				symbol: tokenB,
				amountRaw: borrowRaw != null ? borrowRaw.toString() : '',
				decimals: borrowDec,
				amount: borrowHuman,
				priceUsd: pxBorrow,
				valueUsd: borrowUsd,
				iconUrl: borrowMeta?.icon ?? null,
				priceSource: pxBorrow != null ? 'multiply_list' : 'unavailable',
			},
			equityUsd,
			multiplier,
			apr,
			risk,
			claimableRewards,
			claimableRewardsUsd,
			rewardsStatus,
			claimedRewards: claimed.events,
			claimedRewardsUsd: claimed.usd,
			claimedStatus: claimed.status,
			initialNetValueUsd: initialNet,
			lastUpdateTimeMs: lastUpdate,
			observedAtMs: requestFinishedAtMs,
			freshness: {
				requestFinishedAtMs,
				chainAmountsReadAtMs,
				apiReceivedAtMs,
				apiPositionUpdateTimeMs: lastUpdate,
				ratesCacheAgeMs: vaultMeta.cacheAgeMs,
				rewardsReadAtMs,
				marketListPartial: marketMeta.partial,
			},
			source,
			completeness,
			appUrl: currentMultiplyAppUrl({
				fromMarket,
				collateralCoinType: collateralType,
				debtCoinType: debtType,
			}),
		}

		const equityKnown = equityUsd != null && Number.isFinite(equityUsd)
		const rewardUsdKnown = claimableRewardsUsd != null && Number.isFinite(claimableRewardsUsd)
		const unclaimedRewardUSD = rewardUsdKnown ? claimableRewardsUsd! : Number.NaN

		return {
			id: obligationId,
			protocol: 'cetus',
			poolId: row.leverageOwnerCap ?? obligationId,
			pair: `${tokenA}/${tokenB}`,
			tokenA,
			tokenB,
			tokenAAddress: collateralType,
			tokenBAddress: debtType,
			tokenAIconUrl: supplyMeta?.icon ?? undefined,
			tokenBIconUrl: borrowMeta?.icon ?? undefined,
			tokenADecimals: supplyDec ?? Number.NaN,
			tokenBDecimals: borrowDec ?? Number.NaN,
			fee: 0,
			tickLower: 0,
			tickUpper: 0,
			currentTick: 0,
			currentSqrtPrice: '0',
			// Non-zero sentinel so isEmptyLpPosition is false; not CLMM liquidity.
			liquidity: supplyRaw != null && supplyRaw > 0n ? supplyRaw.toString() : '1',
			lifecycleStatus: 'active',
			// Not a CLMM range — Vaults filter excludes via cetusVault; keep out_of_range so
			// accidental CLMM aggregators never count Multiply as In Range.
			status: 'out_of_range',
			tokenAAmount: supplyHuman ?? Number.NaN,
			// Debt stays on the position for detail UI; exposure aggregators must not treat it as a long asset.
			tokenBAmount: borrowHuman ?? Number.NaN,
			currentPriceA_USD: pxSupply ?? Number.NaN,
			currentPriceB_USD: pxBorrow ?? Number.NaN,
			// Equity only. Unknown equity stays NaN so Net Worth does not book $0.
			currentValueUSD: equityKnown ? equityUsd! : Number.NaN,
			depositedUSD: 0,
			pnlUSD: 0,
			pnlPct: 0,
			unclaimedFeeA: 0,
			unclaimedFeeB: 0,
			unclaimedFeeUSD: 0,
			unclaimedRewardUSD,
			openedAt: 0,
			daysOpen: 0,
			lifetimeEarningsUSD: claimed.usd != null ? claimed.usd : Number.NaN,
			vsHodlDeltaUSD: 0,
			aprEstimatePct: apr.netAprPct ?? Number.NaN,
			currentMultiply,
			cetusVault: {
				vaultId: obligationId,
				lpTokenType: 'current-multiply',
				lpTokenRaw: String(row.leverageOwnerCap ?? obligationId),
				// Compatibility shell only — never store multiplier here (was Share 4% / 4 LP bug).
				lpTokenAmount: 0,
				feeLabel: 'Multiply',
				provider: 'Current',
				quoteCoinType: debtType,
				vaultAprPct: apr.coverage === 'complete' ? (apr.netAprPct ?? undefined) : undefined,
				rewardAprPct: undefined,
				pendingStakeRewards,
			},
		}
	}))

	return built
}
