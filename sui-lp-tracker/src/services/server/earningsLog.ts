/**
 * Server-side LP earnings log, written by the worker every ~15 min.
 * Per open LP position we store the cumulative earned amount (claimed + unclaimed fees/rewards, USD),
 * so a day's income is a simple difference — independent of price moves and of claims.
 * Also stores wallet totals so the morning brief can show "vs yesterday".
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { isCetusVaultPosition } from '@/utils/cetusVault'
import { isCurrentMultiplyVaultPosition } from '@/utils/currentMultiplyVault'
import { claimedEarningsUsdOrNull, unclaimedIncomeMetric } from '@/utils/positionDerivedMetrics'
import { classifyLpBand } from '@/pages/overviewLab/overviewMetrics'
import { clmmRangeFromOpenPosition } from '@/utils/tickPriceRange'
import { totalLifetimeEarningsUsdOrNull } from '@/utils/positionDerivedMetrics'
import type { LendingSnapshot, OpenPosition } from '@/types'

export const SAMPLE_EVERY_MS = 15 * 60_000
const FULL_KEEP_MS = 3 * 24 * 3600_000
const MAX_KEEP_MS = 35 * 24 * 3600_000
const HOUR_MS = 3600_000

export type LpBand = 'in' | 'near' | 'above' | 'below'

export type LpSamplePosition = {
	id: string
	protocol: string
	pair: string
	band: LpBand
	/** Cumulative claimed + unclaimed fees/rewards, USD. null = unknown this sample. */
	earned: number | null
	/** Unclaimed fee / reward legs and claimed history (USD), for the fees-vs-rewards split. */
	uF?: number | null
	uR?: number | null
	claimed?: number | null
	/** 1: claims from the stored LP history are included in `earned`. */
	hist?: 1
	valueUSD: number
	priceMin: number | null
	priceMax: number | null
	priceCur: number | null
}

/** Cetus-style vault (auto-compounding): rewards are tracked, compounded fees are not. */
export type VaultSample = {
	id: string
	label: string
	valueUSD: number
	/** Pending (unclaimed) incentive rewards, USD. */
	pending: number | null
	/** Claimed rewards from history, USD. */
	claimed: number | null
	/**
	 * Leveraged vault (Current Multiply): collateral and debt in coins with the coin price at this
	 * snapshot. Interest accrues into the collateral (income) and the debt (cost).
	 */
	coll?: [number, number] | null
	debt?: [number, number] | null
	/** Unclaimed rewards in coins (coinType → [coins, USD per coin]) at this snapshot. */
	rwTok?: Record<string, [number, number]> | null
	/** Lending vault (Current Earn): interest since the deposit in coins, with the coin price. */
	int?: [number, number]
}

export type LendingBookSample = {
	id: string
	label: string
	netUSD: number
	supplied: number
	borrowed: number
	hf: number | null
	/** Cumulative interest + rewards (price move excluded); null when the protocol has no cashflow. */
	cumulative: number | null
	/** Protocol-reported daily earnings estimate (current rate), USD. */
	dailyEst: number | null
	/** Net APR, percent. */
	apr: number | null
	/** Unclaimed lending rewards at spot, USD. */
	rewardsUSD?: number
	/**
	 * Interest in coins per open supply (+) / borrow (−) since it was opened, with the coin price:
	 * key → [coins, USD per coin]. Lets earnings be measured in coins, so a price move is not income.
	 */
	itok?: Record<string, [number, number]>
	/** Claimed (USD at claim) + unclaimed lending rewards. */
	rwUSD?: number
	/** Unclaimed rewards in coins: coinType → [coins, USD per coin] at this snapshot. */
	rwTok?: Record<string, [number, number]>
	/** Rewards already claimed, USD at claim time. */
	clUSD?: number
	/** 2: `clUSD` holds this book's own claims. Older Current samples also carry Multiply vault claims. */
	clV?: 2
}

/** Unclaimed rewards grouped by coin: coinType → [coins, USD per coin]. */
export function rewardCoins<T>(
	rows: readonly T[],
	pick: (r: T) => [string, number | null | undefined, number | null | undefined],
): Record<string, [number, number]> {
	const out: Record<string, [number, number]> = {}
	for (const r of rows) {
		const [coin, amt, usd] = pick(r)
		if (!coin || amt == null || usd == null || !Number.isFinite(amt) || !Number.isFinite(usd) || amt <= 0) continue
		const prev = out[coin]
		const coins = (prev?.[0] ?? 0) + amt
		out[coin] = [coins, ((prev ? prev[0] * prev[1] : 0) + usd) / coins]
	}
	return out
}

/**
 * Change in rewards between two snapshots, in coins at the later snapshot's prices, plus what was
 * claimed in between (USD at claim). A claim moves coins from "unclaimed" to "claimed": it cancels out.
 */
export function rewardCoinsDelta(
	a: Record<string, [number, number]>,
	b: Record<string, [number, number]>,
	claimedA: number,
	claimedB: number,
): number {
	let d = claimedB - claimedA
	for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
		const before = a[k]?.[0] ?? 0
		const after = b[k]?.[0] ?? 0
		const px = b[k]?.[1] ?? a[k]?.[1] ?? 0
		d += (after - before) * px
	}
	return d
}

/** Coin interest per open position, keyed by side + coin type. Positions without a cost basis are skipped. */
export function lendingInterestTokens(b: LendingSnapshot): Record<string, [number, number]> | undefined {
	const out: Record<string, [number, number]> = {}
	let any = false
	for (const x of b.supplies) {
		if (x.netDeposited == null || !(x.currentAmount > 0)) continue
		const k = `s|${x.coinType}`
		const prev = out[k]
		const amt = x.currentAmount - x.netDeposited
		out[k] = [(prev?.[0] ?? 0) + amt, x.currentValueUSD / x.currentAmount]
		any = true
	}
	for (const x of b.borrows) {
		if (x.netBorrowed == null || !(x.currentDebt > 0)) continue
		const k = `b|${x.coinType}`
		const prev = out[k]
		const amt = -(x.currentDebt - x.netBorrowed)
		out[k] = [(prev?.[0] ?? 0) + amt, x.currentDebtUSD / x.currentDebt]
		any = true
	}
	return any ? out : undefined
}

export type LendingBooksInput = Partial<Record<'alphalend' | 'navi' | 'current' | 'suilend' | 'scallop', LendingSnapshot | null | undefined>>

const BOOK_LABELS: Record<keyof LendingBooksInput, string> = {
	alphalend: 'AlphaLend',
	navi: 'Navi',
	current: 'Current',
	suilend: 'Suilend',
	scallop: 'Scallop',
}

export type EarningsSample = {
	ts: number
	net: number
	walletUSD: number
	lpUSD: number
	lendingNetUSD: number
	positions: LpSamplePosition[]
	/** Per lending protocol book (added in 2.7.1; absent in older samples). */
	lending?: LendingBookSample[]
	vaults?: VaultSample[]
}

export type EarningsLogFile = {
	version: 1
	wallets: Record<string, EarningsSample[]>
}

export function earningsLogPath(overviewCacheFile: string): string {
	return overviewCacheFile.replace(/overview-cache\.json$/, 'earnings-log.json')
}

export function readEarningsLog(file: string): EarningsLogFile {
	try {
		const p = JSON.parse(readFileSync(file, 'utf8')) as Partial<EarningsLogFile>
		if (p?.version === 1 && p.wallets && typeof p.wallets === 'object') return p as EarningsLogFile
	} catch {
		/* first run */
	}
	return { version: 1, wallets: {} }
}

export function writeEarningsLog(file: string, log: EarningsLogFile): void {
	if (!existsSync(path.dirname(file))) mkdirSync(path.dirname(file), { recursive: true })
	const tmp = `${file}.${process.pid}.${Date.now()}.tmp`
	writeFileSync(tmp, JSON.stringify(log), 'utf8')
	renameSync(tmp, file)
}

const fin = (n: unknown): number | null => (typeof n === 'number' && Number.isFinite(n) ? n : null)

export function buildEarningsSample(
	totals: { net: number; walletUSD: number; lpUSD: number; lendingNetUSD: number },
	positions: readonly OpenPosition[],
	now: number,
	books?: LendingBooksInput,
): EarningsSample {
	const out: LpSamplePosition[] = []
	const vaults: VaultSample[] = []
	for (const p of positions) {
		const cm = p.currentMultiply
		if (cm?.kind === 'current_multiply') {
			const leg = (l: typeof cm.collateral): [number, number] | null =>
				l.amount != null && l.priceUsd != null && Number.isFinite(l.amount) && Number.isFinite(l.priceUsd)
					? [l.amount, l.priceUsd]
					: null
			vaults.push({
				id: p.id,
				label: `Current Multiply ${cm.collateral.symbol}/${cm.debt.symbol}`,
				valueUSD: fin(cm.equityUsd) ?? fin(p.currentValueUSD) ?? 0,
				pending: cm.rewardsStatus === 'unavailable' ? null : (fin(cm.claimableRewardsUsd) ?? 0),
				claimed: cm.claimedStatus === 'unavailable' ? null : (fin(cm.claimedRewardsUsd) ?? 0),
				coll: leg(cm.collateral),
				debt: leg(cm.debt),
				rwTok:
					cm.rewardsStatus === 'unavailable'
						? null
						: rewardCoins(cm.claimableRewards, (r) => [r.coinType, r.amount, r.amountUsd]),
			})
			continue
		}
		if (isCurrentMultiplyVaultPosition(p)) continue
		if (isCetusVaultPosition(p)) {
			const ce = p.currentEarn
			if (ce?.kind === 'current_earn') {
				vaults.push({
					id: p.id,
					label: ce.name,
					valueUSD: fin(p.currentValueUSD) ?? 0,
					pending: fin(ce.claimableRewardsUsd),
					claimed: fin(ce.claimedRewardsUsd),
					rwTok: ce.claimableRewards ? rewardCoins(ce.claimableRewards, (r) => [r.coinType, r.amount, r.amountUsd]) : null,
					...(ce.earnedAmount != null && ce.priceUsd != null
						? { int: [ce.earnedAmount, ce.priceUsd] as [number, number] }
						: {}),
				})
				continue
			}
			const pend = p.cetusVault?.pendingStakeRewards
			vaults.push({
				id: p.id,
				label: `${p.protocol} ${p.pair}`,
				valueUSD: fin(p.currentValueUSD) ?? 0,
				pending: pend ? pend.reduce((a, r) => a + (fin(r.amountUSD) ?? 0), 0) : null,
				claimed: claimedEarningsUsdOrNull(p),
			})
			continue
		}
		const band = classifyLpBand(p)
		if (band !== 'in' && band !== 'near' && band !== 'above' && band !== 'below') continue
		const range = (() => {
			try {
				return clmmRangeFromOpenPosition(p)
			} catch {
				return null
			}
		})()
		out.push({
			id: p.id,
			protocol: p.protocol,
			pair: p.pair,
			band,
			earned: fin(totalLifetimeEarningsUsdOrNull(p)),
			...(claimedEarningsUsdOrNull(p) != null ? { hist: 1 as const } : {}),
			...(() => {
				const u = unclaimedIncomeMetric(p)
				return u.complete
					? { uF: fin(Math.max(0, p.unclaimedFeeUSD)), uR: fin(Math.max(0, p.unclaimedRewardUSD)), claimed: claimedEarningsUsdOrNull(p) }
					: { uF: null, uR: null, claimed: claimedEarningsUsdOrNull(p) }
			})(),
			valueUSD: fin(p.currentValueUSD) ?? 0,
			priceMin: fin(range?.priceMin),
			priceMax: fin(range?.priceMax),
			priceCur: fin(range?.priceCurrent),
		})
	}
	const lending: LendingBookSample[] = []
	for (const [id, b] of Object.entries(books ?? {}) as Array<[keyof LendingBooksInput, LendingSnapshot | null | undefined]>) {
		if (!b || (b.supplies.length === 0 && b.borrows.length === 0)) continue
		lending.push({
			id,
			label: BOOK_LABELS[id],
			netUSD: fin(b.netValueUSD) ?? 0,
			supplied: fin(b.totalSuppliedUSD) ?? 0,
			borrowed: fin(b.totalBorrowedUSD) ?? 0,
			hf: fin(b.healthFactor),
			cumulative: fin(b.cashflowUsd?.resultUSD),
			dailyEst: fin(b.dailyEarningsUSD),
			apr: b.netAPR != null && Number.isFinite(b.netAPR) ? b.netAPR * 100 : null,
			rewardsUSD: (b.rewardsToClaim ?? []).reduce((a, r) => a + (fin(r.valueUSD) ?? 0), 0),
			itok: b.cashflowUsd ? lendingInterestTokens(b) : undefined,
			rwUSD: b.cashflowUsd && b.cashflowUsd.claimsExact !== false
				? (fin(b.cashflowUsd.claimedRewardsUSD) ?? 0) + (b.rewardsToClaim ?? []).reduce((a, r) => a + (fin(r.valueUSD) ?? 0), 0)
				: undefined,
			rwTok: b.cashflowUsd ? rewardCoins(b.rewardsToClaim ?? [], (r) => [r.coinType, r.amount, r.valueUSD]) : undefined,
			...(b.cashflowUsd && b.cashflowUsd.claimsExact !== false
				? { clUSD: fin(b.cashflowUsd.claimedRewardsUSD) ?? 0, ...(b.cashflowUsd.claimsExact ? { clV: 2 as const } : {}) }
				: {}),
		})
	}
	return { ts: now, net: totals.net, walletUSD: totals.walletUSD, lpUSD: totals.lpUSD, lendingNetUSD: totals.lendingNetUSD, positions: out, lending, vaults }
}

/** Append a sample if the last one is older than SAMPLE_EVERY_MS; prune old history. Returns true if appended. */
export function appendSample(log: EarningsLogFile, wallet: string, sample: EarningsSample): boolean {
	const list = log.wallets[wallet] ?? []
	const last = list[list.length - 1]
	if (last && sample.ts - last.ts < SAMPLE_EVERY_MS) return false
	list.push(sample)
	// Keep everything for 3 days, then one sample per hour up to 35 days.
	const kept: EarningsSample[] = []
	let lastHour = -1
	for (const s of list) {
		const age = sample.ts - s.ts
		if (age > MAX_KEEP_MS) continue
		if (age > FULL_KEEP_MS) {
			const h = Math.floor(s.ts / HOUR_MS)
			if (h === lastHour) continue
			lastHour = h
		}
		kept.push(s)
	}
	log.wallets[wallet] = kept
	return true
}

/** Latest sample at or before `target`, no more than `maxGapMs` older. */
export function sampleAtOrBefore(list: readonly EarningsSample[], target: number, maxGapMs = 3 * HOUR_MS): EarningsSample | null {
	let best: EarningsSample | null = null
	for (const s of list) {
		if (s.ts <= target) best = s
		else break
	}
	return best && target - best.ts <= maxGapMs ? best : null
}

/** Earned between two samples for one position (clamped ≥ 0; null if unknown / position is new). */
export function earnedDelta(from: EarningsSample | null, to: EarningsSample | null, id: string): number | null {
	if (!from || !to) return null
	const a = from.positions.find((p) => p.id === id)
	const b = to.positions.find((p) => p.id === id)
	if (a?.earned == null || b?.earned == null) return null
	if (a.hist !== b.hist) {
		// History appeared (or was unavailable) in between: old claims are not new income.
		if (a.uF == null || a.uR == null || b.uF == null || b.uR == null) return null
		return Math.max(0, b.uF + b.uR - (a.uF + a.uR))
	}
	return Math.max(0, b.earned - a.earned)
}

/** Total earned between two samples across positions known in both. */
export function totalEarnedDelta(from: EarningsSample | null, to: EarningsSample | null): number | null {
	if (!from || !to) return null
	let sum = 0
	let any = false
	for (const p of to.positions) {
		const d = earnedDelta(from, to, p.id)
		if (d == null) continue
		sum += d
		any = true
	}
	return any ? sum : null
}

/** How long (ms) the position has been continuously on its current out-of-range side. */
export function outOfRangeForMs(list: readonly EarningsSample[], id: string, now: number): number | null {
	const cur = list[list.length - 1]?.positions.find((p) => p.id === id)
	if (!cur || (cur.band !== 'above' && cur.band !== 'below')) return null
	let since = list[list.length - 1]!.ts
	for (let i = list.length - 1; i >= 0; i--) {
		const p = list[i]!.positions.find((x) => x.id === id)
		if (!p || p.band !== cur.band) break
		since = list[i]!.ts
	}
	return now - since
}

export type LendingEarned = { usd: number; estimated: boolean }

/** Vault rewards claimed so far (USD), over the vaults present in both samples. */
function vaultClaims(from: EarningsSample, to: EarningsSample): { before: number; after: number } {
	let before = 0
	let after = 0
	for (const v of to.vaults ?? []) {
		const a = from.vaults?.find((x) => x.id === v.id)
		if (a?.claimed == null || v.claimed == null) continue
		before += a.claimed
		after += v.claimed
	}
	return { before, after }
}

/**
 * Rewards this book claimed between two samples, USD. Older Current samples summed whole claim
 * transactions, vault rewards included; those are taken out because the vault reports them itself.
 */
export function claimedBetween(from: EarningsSample, to: EarningsSample, a: LendingBookSample, b: LendingBookSample): number | null {
	if (a.clUSD == null || b.clUSD == null) return null
	if (b.id !== 'current' || (a.clV === 2 && b.clV === 2)) return b.clUSD - a.clUSD
	const vault = vaultClaims(from, to)
	if (a.clV !== 2 && b.clV !== 2) return b.clUSD - a.clUSD - Math.max(0, vault.after - vault.before)
	// The sample where the old total turns into the new one: compare like with like, never a negative step.
	return Math.max(0, b.clUSD - (a.clUSD - vault.before))
}

/**
 * Interest + rewards earned by one lending book between two samples.
 * Uses the cumulative cashflow difference; falls back to the protocol's daily estimate when the
 * cashflow is missing or jumps implausibly (history rescan, deposit/closure), flagged `estimated`.
 */
export function lendingEarned(from: EarningsSample | null, to: EarningsSample | null, id: string): LendingEarned | null {
	if (!from || !to) return null
	const a = from.lending?.find((b) => b.id === id)
	const b = to.lending?.find((x) => x.id === id)
	if (!b) return null
	const spanDays = (to.ts - from.ts) / 86_400_000
	const cap = Math.max(1, b.netUSD) * 0.05 * Math.max(spanDays, 0.1)
	// Measured, snapshot to snapshot: interest added to the deposits (coins) − interest added to the debt
	// (coins), at this snapshot's prices, plus rewards for supplying and borrowing (claimed + unclaimed).
	const claimed = a ? claimedBetween(from, to, a, b) : null
	const coinRewards = a?.rwTok && b.rwTok && claimed != null ? rewardCoinsDelta(a.rwTok, b.rwTok, 0, claimed) : null
	if (a?.itok && b.itok && (coinRewards != null || (a.rwUSD != null && b.rwUSD != null))) {
		// USD totals (older samples): swap the raw claimed difference for the corrected one.
		const rawClaimed = a.clUSD != null && b.clUSD != null ? b.clUSD - a.clUSD : 0
		let d = coinRewards ?? b.rwUSD! - a.rwUSD! - rawClaimed + (claimed ?? 0)
		for (const [k, [amt, px]] of Object.entries(b.itok)) {
			const before = a.itok[k]
			if (!before) continue // opened in between: no baseline yet
			d += (amt - before[0]) * px
		}
		if (Math.abs(d) <= cap) return { usd: d, estimated: false }
	}
	// Older samples carry USD totals only; those swing with prices, so they are not counted.
	return null
}

export function totalLendingEarned(from: EarningsSample | null, to: EarningsSample | null): LendingEarned | null {
	if (!from || !to?.lending) return null
	let usd = 0
	let any = false
	let estimated = false
	for (const b of to.lending) {
		const e = lendingEarned(from, to, b.id)
		if (!e) continue
		usd += e.usd
		any = true
		estimated = estimated || e.estimated
	}
	return any ? { usd, estimated } : null
}
