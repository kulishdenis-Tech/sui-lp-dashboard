import { describe, expect, it } from 'vitest'
import { addDays, niceTicks, periodRows, periodStart, periodStats, weekdayShort } from '@/components/earnings/earningsStats'
import type { EarningsDailyRow } from '@/components/earnings/useEarningsDaily'

const row = (day: string, total: number, capital = 1000): EarningsDailyRow => ({
	day, total, lpFees: total, lpRewards: 0, vault: 0, lending: 0, capital,
})

describe('earningsStats', () => {
	it('computes period starts', () => {
		expect(periodStart('7d', '2026-12-02')).toBe('2026-11-26')
		expect(periodStart('mtd', '2026-12-02')).toBe('2026-12-01')
		expect(periodStart('qtd', '2026-11-15')).toBe('2026-10-01')
		expect(periodStart('ytd', '2026-12-02')).toBe('2026-01-01')
		expect(addDays('2026-03-01', -1)).toBe('2026-02-28')
		expect(weekdayShort('2026-12-02')).toBe('We')
	})
	it('fills quiet days with zeros and carries capital', () => {
		const out = periodRows([row('2026-11-30', 5, 900), row('2026-12-02', 3, 950)], '7d', '2026-12-02')
		expect(out).toHaveLength(7)
		expect(out.find((r) => r.day === '2026-12-01')).toMatchObject({ total: 0, capital: 900 })
	})
	it('starts open periods at the first recorded day', () => {
		const out = periodRows([row('2026-11-30', 5)], 'ytd', '2026-12-02')
		expect(out.map((r) => r.day)).toEqual(['2026-11-30', '2026-12-01', '2026-12-02'])
	})
	it('stats: avg divides by covered days, worst skips today', () => {
		const pts = [row('2026-12-01', 10), row('2026-12-02', 2)]
		const s = periodStats(pts, '2026-12-02', 0.5)
		expect(s.sum).toBe(12)
		expect(s.covered).toBeCloseTo(1.5)
		expect(s.avgDay).toBeCloseTo(8)
		expect(s.best?.day).toBe('2026-12-01')
		expect(s.worst?.day).toBe('2026-12-01')
		expect(s.base).toBe(1000)
	})
	it('nice ticks include zero', () => {
		const t = niceTicks(0, 37)
		expect(t[0]).toBe(0)
		expect(t[t.length - 1]).toBeGreaterThanOrEqual(37)
		expect(t.length).toBeLessThanOrEqual(6)
	})
})
