import { describe, expect, it } from 'vitest'
import {
	appendSample,
	earnedDelta,
	outOfRangeForMs,
	sampleAtOrBefore,
	totalEarnedDelta,
	lendingEarned,
	totalLendingEarned,
	type LendingBookSample,
	type EarningsLogFile,
	type EarningsSample,
	type LpSamplePosition,
} from '@/services/server/earningsLog'
import { buildMorningBrief, kyivParts, shouldSendBrief } from '@/services/server/morningBrief'
import type { OverviewRiskLite } from '@/services/server/overviewTypes'

const MIN = 60_000
const H = 60 * MIN
const T0 = Date.UTC(2026, 10, 30, 5, 0) // 07:00 Kyiv (UTC+2)

const pos = (id: string, earned: number | null, band: LpSamplePosition['band'] = 'in'): LpSamplePosition => ({
	id,
	protocol: 'cetus',
	pair: `SUI/USDC-${id}`,
	band,
	earned,
	valueUSD: 1000,
	priceMin: 1.62,
	priceMax: 1.95,
	priceCur: 1.78,
})
const sample = (ts: number, positions: LpSamplePosition[], lp = 7900, net = 12000): EarningsSample => ({
	ts,
	net,
	walletUSD: 2300,
	lpUSD: lp,
	lendingNetUSD: 2200,
	positions,
})

describe('earnings log', () => {
	it('samples at most every 15 minutes', () => {
		const log: EarningsLogFile = { version: 1, wallets: {} }
		expect(appendSample(log, 'w', sample(T0, []))).toBe(true)
		expect(appendSample(log, 'w', sample(T0 + 5 * MIN, []))).toBe(false)
		expect(appendSample(log, 'w', sample(T0 + 15 * MIN, []))).toBe(true)
		expect(log.wallets.w).toHaveLength(2)
	})

	it('thins samples older than 3 days to hourly', () => {
		const log: EarningsLogFile = { version: 1, wallets: {} }
		for (let t = 0; t < 5 * 24 * 4; t++) appendSample(log, 'w', sample(T0 + t * 15 * MIN, []))
		const n = log.wallets.w.length
		expect(n).toBeLessThan(5 * 24 * 4)
		expect(n).toBeGreaterThan(3 * 24 * 4)
	})

	it('earned delta is clamped, null for new positions, and finds reference samples', () => {
		const a = sample(T0, [pos('a', 10), pos('b', 5)])
		const b = sample(T0 + 24 * H, [pos('a', 12.5), pos('b', 4), pos('c', 1)])
		expect(earnedDelta(a, b, 'a')).toBeCloseTo(2.5)
		expect(earnedDelta(a, b, 'b')).toBe(0)
		expect(earnedDelta(a, b, 'c')).toBeNull()
		expect(totalEarnedDelta(a, b)).toBeCloseTo(2.5)
		expect(sampleAtOrBefore([a, b], T0 + 2 * MIN)?.ts).toBe(T0)
		expect(sampleAtOrBefore([a], T0 + 10 * H)).toBeNull() // too old a reference
	})

	it('measures how long a position has been out of range', () => {
		const list = [
			sample(T0, [pos('a', 1, 'in')]),
			sample(T0 + H, [pos('a', 1, 'below')]),
			sample(T0 + 2 * H, [pos('a', 1, 'below')]),
		]
		expect(outOfRangeForMs(list, 'a', T0 + 3 * H)).toBe(2 * H)
		expect(outOfRangeForMs([sample(T0, [pos('a', 1)])], 'a', T0 + H)).toBeNull()
	})
})

describe('morning brief', () => {
	it('schedules once per Kyiv day between 07:00 and 12:00', () => {
		expect(kyivParts(T0)).toEqual({ date: '2026-11-30', hour: 7 })
		expect(shouldSendBrief(T0, null)).toBe(true)
		expect(shouldSendBrief(T0, '2026-11-30')).toBe(false)
		expect(shouldSendBrief(T0 - H, null)).toBe(false) // 06:00
		expect(shouldSendBrief(T0 + 6 * H, null)).toBe(false) // 13:00: missed the morning
	})

	const risk: OverviewRiskLite[] = [
		{ id: 'loop', walletLabel: 'W', protocolLabel: 'Multiplier', positionLabel: 'USDSUI/USDC', healthFactor: 1.13, suiLiquidationPriceUSD: null, stableLoop: true, pegRate: 0.9991, pegAlert: 'ok' },
	]

	it('says it is collecting data before 24h of history exists', () => {
		const text = buildMorningBrief({ now: T0, walletShort: '0x925e…44b9', list: [sample(T0, [pos('a', 10)])], riskRows: risk })!
		expect(text).toContain('collecting data')
		expect(text).toContain('Total $12,000')
		expect(text).toContain('peg 0.9991')
		expect(text).not.toContain('Health Factor')
	})

	it('shows deltas, earned per position with yesterday and state', () => {
		const list = [
			sample(T0 - 48 * H, [pos('a', 100), pos('b', 50)], 7700, 11700),
			sample(T0 - 24 * H, [pos('a', 107.4), pos('b', 56.9)], 7793, 11874),
			sample(T0 - 6 * H, [pos('a', 112), pos('b', 60, 'below')], 7850, 11950),
			sample(T0, [pos('a', 116.5), pos('b', 63, 'below')], 7905, 12000),
		]
		const text = buildMorningBrief({ now: T0, walletShort: '0x925e…44b9', list, riskRows: risk })!
		expect(text).toContain('Total $12,000')
		expect(text).toContain('+$126')
		expect(text).toContain('Earned 24h: <b>$15.20</b>')
		expect(text).toContain('SUI/USDC-a')
		expect(text).toContain('out of range ↓ 6h')
		expect(text).toContain('In range 1 of 2')
	})
})

describe('lending earnings', () => {
	const book = (cumulative: number | null, over: Partial<LendingBookSample> = {}): LendingBookSample => ({
		id: 'current',
		label: 'Current',
		netUSD: 1200,
		supplied: 4800,
		borrowed: 3600,
		hf: 1.13,
		cumulative,
		dailyEst: 1.9,
		apr: 14.2,
		...over,
	})
	const withLend = (ts: number, b: LendingBookSample): EarningsSample => ({ ...sample(ts, []), lending: [b] })

	it('never uses the protocol rate; jumps without coin data give nothing', () => {
		const e = lendingEarned(withLend(T0 - 24 * H, book(10)), withLend(T0, book(400)), 'current')
		expect(e).toBeNull()
		expect(totalLendingEarned(withLend(T0 - 24 * H, book(10)), withLend(T0, book(11.8)))).toBeNull()
	})

	it('rewards in coins: a reward-token price move is not income, a claim cancels out', () => {
		const a = book(0, { itok: {}, rwTok: { R: [10, 2] }, clUSD: 0 })
		const b = book(0, { itok: {}, rwTok: { R: [11, 1] }, clUSD: 0 })
		expect(lendingEarned(withLend(T0 - H, a), withLend(T0, b), 'current')?.usd).toBeCloseTo(1)
		const claimed = book(0, { itok: {}, rwTok: {}, clUSD: 11 })
		expect(lendingEarned(withLend(T0 - H, b), withLend(T0, claimed), 'current')?.usd).toBeCloseTo(0)
	})

	it('borrow interest is a cost, supply interest and rewards are income', () => {
		// +2 SUI supply interest @ $1.5, +4 USDC borrow interest, +$1 rewards → 3 − 4 + 1 = 0
		const a = book(0, { itok: { 's|SUI': [10, 1.6], 'b|USDC': [-20, 1] }, rwUSD: 5 })
		const b = book(0, { itok: { 's|SUI': [12, 1.5], 'b|USDC': [-24, 1] }, rwUSD: 6 })
		expect(lendingEarned(withLend(T0 - 24 * H, a), withLend(T0, b), 'current')?.usd).toBeCloseTo(0)
	})

	it('without a rate: interest in coins, so a price drop is not a loss', () => {
		// 100 SUI of interest at $2 → 101 SUI at $1.5: +1 SUI earned (= $1.5), not −$48.5
		const a = book(200, { dailyEst: null, itok: { 's|SUI': [100, 2] }, rwUSD: 5 })
		const b = book(151.5, { dailyEst: null, itok: { 's|SUI': [101, 1.5] }, rwUSD: 5.2 })
		const e = lendingEarned(withLend(T0 - 24 * H, a), withLend(T0, b), 'current')
		expect(e?.estimated).toBe(false)
		expect(e?.usd).toBeCloseTo(1.7)
	})

	it('renders lending earnings in the brief', () => {
		const at = (ts: number, coins: number) => withLend(ts, book(null, { itok: { 's|SUI': [coins, 1] }, rwTok: {}, clUSD: 0 }))
		const text = buildMorningBrief({ now: T0, walletShort: 'w', list: [at(T0 - 48 * H, 6.4), at(T0 - 24 * H, 8.2), at(T0, 10)], riskRows: [] })!
		expect(text).toContain('Lending net $1.80')
	})
})
