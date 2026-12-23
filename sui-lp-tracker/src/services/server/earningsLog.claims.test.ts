import { describe, expect, it } from 'vitest'
import {
	claimedBetween,
	earnedDelta,
	lendingEarned,
	type EarningsSample,
	type LendingBookSample,
	type LpSamplePosition,
	type VaultSample,
} from '@/services/server/earningsLog'

const book = (over: Partial<LendingBookSample>): LendingBookSample => ({
	id: 'current', label: 'Current', netUSD: 10_000, supplied: 20_000, borrowed: 10_000, hf: 1.5,
	cumulative: null, dailyEst: null, apr: null, itok: { 'supply|S': [10, 1] }, rwTok: {}, rwUSD: 0, clUSD: 0, ...over,
})
const vault = (claimed: number): VaultSample => ({ id: 'm', label: 'Multiply', valueUSD: 1, pending: 0, claimed })
const sample = (ts: number, b: LendingBookSample, claimedByVault: number): EarningsSample => ({
	ts, net: 0, walletUSD: 0, lpUSD: 0, lendingNetUSD: 0, positions: [], lending: [b], vaults: [vault(claimedByVault)],
})
const DAY = 86_400_000

describe('rewards claimed by a lending book', () => {
	it('old samples: the vault share of a joint claim is taken out', () => {
		// 2026-12-20: 34.9 of the vault and 3.1 of lending claimed in one transaction.
		const a = sample(0, book({ clUSD: 100 }), 50)
		const b = sample(DAY, book({ clUSD: 138 }), 84.9)
		expect(claimedBetween(a, b, a.lending![0]!, b.lending![0]!)).toBeCloseTo(3.1)
	})

	it('new samples: the book reports only its own claims', () => {
		const a = sample(0, book({ clUSD: 15, clV: 2 }), 50)
		const b = sample(DAY, book({ clUSD: 18, clV: 2 }), 84.9)
		expect(claimedBetween(a, b, a.lending![0]!, b.lending![0]!)).toBeCloseTo(3)
	})

	it('the switch from old to new counters is not a loss and not income', () => {
		const a = sample(0, book({ clUSD: 138 }), 84.9)
		const same = sample(DAY, book({ clUSD: 53.1, clV: 2 }), 84.9)
		expect(claimedBetween(a, same, a.lending![0]!, same.lending![0]!)).toBeCloseTo(0)
		const claimedAfter = sample(DAY, book({ clUSD: 55.1, clV: 2 }), 84.9)
		expect(claimedBetween(a, claimedAfter, a.lending![0]!, claimedAfter.lending![0]!)).toBeCloseTo(2)
	})

	it('other protocols are untouched by vault claims', () => {
		const a = sample(0, book({ id: 'navi', clUSD: 1 }), 0)
		const b = sample(DAY, book({ id: 'navi', clUSD: 4 }), 100)
		expect(claimedBetween(a, b, a.lending![0]!, b.lending![0]!)).toBe(3)
	})

	it('unknown claims stay unknown', () => {
		const a = sample(0, book({ clUSD: undefined }), 0)
		const b = sample(DAY, book({ clUSD: 4 }), 0)
		expect(claimedBetween(a, b, a.lending![0]!, b.lending![0]!)).toBeNull()
	})
})

describe('lendingEarned on a claim day', () => {
	const day = (over: Partial<LendingBookSample>, before: Partial<LendingBookSample>) => {
		const a = sample(0, book(before), 50)
		const b = sample(DAY, book(over), 84.9)
		return lendingEarned(a, b, 'current')
	}

	it('coins: interest + the book’s own claim, without the vault’s 34.9', () => {
		const r = day(
			{ clUSD: 138, itok: { 'supply|S': [12, 1] }, rwTok: { R: [0.1, 1] } },
			{ clUSD: 100, itok: { 'supply|S': [10, 1] }, rwTok: { R: [3, 1] } },
		)
		// interest 2 + (0.1 − 3 unclaimed) + 3.1 claimed
		expect(r).toEqual({ usd: expect.closeTo(2.2), estimated: false })
	})

	it('samples without reward coins: same correction on USD totals', () => {
		const r = day(
			{ clUSD: 138, rwUSD: 138.1, rwTok: undefined, itok: { 'supply|S': [12, 1] } },
			{ clUSD: 100, rwUSD: 103, rwTok: undefined, itok: { 'supply|S': [10, 1] } },
		)
		expect(r).toEqual({ usd: expect.closeTo(2.2), estimated: false })
	})
})

describe('earnedDelta', () => {
	const lp = (over: Partial<LpSamplePosition>): LpSamplePosition => ({
		id: 'p', protocol: 'cetus', pair: 'A/B', band: 'in', earned: 0, uF: 0, uR: 0, valueUSD: 1, priceMin: null, priceMax: null, priceCur: null, ...over,
	})
	const at = (ts: number, p: LpSamplePosition): EarningsSample => ({ ts, net: 0, walletUSD: 0, lpUSD: 0, lendingNetUSD: 0, positions: [p] })

	it('claims stay inside the total once the history is known', () => {
		expect(earnedDelta(at(0, lp({ earned: 40, hist: 1, uF: 5 })), at(1, lp({ earned: 41, hist: 1, uF: 0.5 })), 'p')).toBe(1)
	})
	it('old claims that appear with the history are not today’s income', () => {
		expect(earnedDelta(at(0, lp({ earned: 5, uF: 5 })), at(1, lp({ earned: 205.5, hist: 1, uF: 5.5 })), 'p')).toBeCloseTo(0.5)
	})
	it('unknown legs across the switch give no number', () => {
		expect(earnedDelta(at(0, lp({ earned: 5, uF: null })), at(1, lp({ earned: 205, hist: 1 })), 'p')).toBeNull()
	})
})
