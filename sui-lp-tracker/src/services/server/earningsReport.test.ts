import { describe, expect, it } from 'vitest'
import type { EarningsSample, LpSamplePosition } from '@/services/server/earningsLog'
import { periodReport, unclaimedNow } from '@/services/server/earningsReport'
import { buildMorningBrief, buildWeeklyBrief, shouldSendWeekly } from '@/services/server/morningBrief'

const H = 3600_000
const D = 24 * H
const T0 = Date.UTC(2026, 11, 7, 5, 0) // Mon 7 Dec 2026, 07:00 Kyiv

const pos = (id: string, uF: number, uR: number, claimed: number): LpSamplePosition => ({
	id,
	protocol: 'cetus',
	pair: 'SUI/USDC',
	band: 'in',
	earned: uF + uR + claimed,
	uF,
	uR,
	claimed,
	valueUSD: 1000,
	priceMin: 1.6,
	priceMax: 2,
	priceCur: 1.8,
})
const s = (ts: number, positions: LpSamplePosition[], extra: Partial<EarningsSample> = {}): EarningsSample => ({
	ts,
	net: 12000,
	walletUSD: 2000,
	lpUSD: 8000,
	lendingNetUSD: 2000,
	positions,
	...extra,
})

describe('period report', () => {
	it('splits fees and rewards exactly when nothing was claimed', () => {
		const a = s(T0 - D, [pos('a', 1, 1, 0)])
		const b = s(T0, [pos('a', 4, 2, 0)])
		const r = periodReport(a, b)!
		expect(r.lpFees).toBeCloseTo(3)
		expect(r.lpRewards).toBeCloseTo(1)
		expect(r.total).toBeCloseTo(4)
	})

	it('survives a claim: only new accrual counts, claimed amount split by the pre-claim mix', () => {
		const a = s(T0 - D, [pos('a', 6, 2, 10)])
		// claimed 8 (6 fees + 2 rewards), then 1 new fee + 1 new reward accrued
		const b = s(T0, [pos('a', 1, 1, 18)])
		const r = periodReport(a, b)!
		expect(r.total).toBeCloseTo(2)
		expect(r.lpFees!).toBeCloseTo(1)
		expect(r.lpRewards!).toBeCloseTo(1)
	})

	it('counts vault rewards and unclaimed rewards across LP, vault and lending', () => {
		const vault = (pending: number, claimed: number) => ({ vaults: [{ id: 'v', label: 'cetus vault', valueUSD: 500, pending, claimed }] })
		const a = s(T0 - D, [pos('a', 0, 0, 0)], vault(2, 0))
		const b = s(T0, [pos('a', 1, 3, 0)], {
			...vault(5, 0),
			lending: [{ id: 'current', label: 'Current', netUSD: 1000, supplied: 1, borrowed: 0, hf: null, cumulative: null, dailyEst: 1, apr: 5, rewardsUSD: 4 }],
		})
		expect(periodReport(a, b)!.vaultRewards).toBeCloseTo(3)
		const u = unclaimedNow(b)
		expect(u.lpRewards).toBe(3)
		expect(u.vault).toBe(5)
		expect(u.lending).toBe(4)
		expect(u.rewards).toBe(12)
		expect(u.total).toBe(13)
	})
})

describe('brief layout', () => {
	const mk = (k: number): EarningsSample =>
		s(T0 - k * D, [pos('a', 1 + (7 - k), 1, 0)], {
			vaults: [{ id: 'v', label: 'cetus vault', valueUSD: 500, pending: 1 + (7 - k) * 0.2, claimed: 0 }],
		})
	const list = [14, 7, 6, 5, 4, 3, 2, 1, 0].map(mk)

	it('daily brief opens with overall earned and unclaimed rewards', () => {
		const text = buildMorningBrief({ now: T0, walletShort: 'w', list, riskRows: [] })!
		const lines = text.split('\n')
		expect(lines[2]).toContain('Earned 24h')
		expect(text).toContain('Unclaimed now')
		expect(text).toContain('LP fees')
		expect(text).toContain('Vault rewards')
		expect(text.indexOf('Earned 24h')).toBeLessThan(text.indexOf('Total $'))
	})

	it('weekly brief runs on Monday mornings only and shows per-day earnings', () => {
		expect(shouldSendWeekly(T0, null)).toBe(true)
		expect(shouldSendWeekly(T0, '2026-12-07')).toBe(false)
		expect(shouldSendWeekly(T0 + D, null)).toBe(false)
		const text = buildWeeklyBrief({ now: T0, walletShort: 'w', list })!
		expect(text).toContain('weekly')
		expect(text).toContain('Earned 7d')
		expect(text).toContain('Per day:')
		expect(text).toContain('Best day:')
		expect(text).toContain('Top LP (7d)')
	})
})
