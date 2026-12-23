import { describe, expect, it } from 'vitest'
import { chartGrid } from '@/components/portfolioHistory/chartGrid'
import type { PortfolioSnapshot } from '@/services/portfolioSnapshotIdb'

const HOUR = 3600_000
const DAY = 24 * HOUR
const NOW = Date.UTC(2026, 11, 23, 12, 50)
const END = Date.UTC(2026, 11, 23, 12, 45)

const snap = (hourBucket: number): PortfolioSnapshot => ({
	id: String(hourBucket), walletAddr: '0x1', hourBucket, ts: hourBucket + 60_000,
	lpUSD: 1, aftermathUSD: 0, lendingNetUSD: 1, walletUSD: 1, totalUSD: hourBucket,
})
/** 15-min points for 8 days, hourly before: what the server sends. */
function series(days: number): PortfolioSnapshot[] {
	const out: PortfolioSnapshot[] = []
	for (let t = END - days * DAY; t <= END; t += t < END - 8 * DAY ? HOUR : 15 * 60_000) out.push(snap(t))
	return out
}

describe('chartGrid', () => {
	it.each([['24h', 1], ['7d', 7], ['30d', 30]] as const)('%s spans exactly its period with even steps', (range, days) => {
		const cells = chartGrid(series(40).filter((s) => s.ts >= NOW - days * DAY), range, NOW)
		expect(cells[cells.length - 1]!.t - cells[0]!.t).toBe(days * DAY)
		expect(cells[cells.length - 1]!.t).toBe(END)
		const steps = new Set(cells.slice(1).map((c, i) => c.t - cells[i]!.t))
		expect(steps.size).toBe(1)
		expect(cells.length).toBeLessThanOrEqual(401)
		// The day a week ago sits where it belongs on the time axis, not where its index puts it.
		expect(cells.filter((c) => c.snap).length).toBeGreaterThan(cells.length - 3)
	})

	it('keeps the full period when history is shorter than it', () => {
		const cells = chartGrid(series(10), '30d', NOW)
		expect(cells[cells.length - 1]!.t - cells[0]!.t).toBe(30 * DAY)
		expect(cells[0]!.snap).toBeNull()
		expect(cells.findIndex((c) => c.snap) / cells.length).toBeCloseTo(20 / 30, 1)
	})

	it('keeps the newest snapshot of each step and never places it before it was taken', () => {
		const cells = chartGrid(series(30), '30d', NOW)
		const lastCell = cells[cells.length - 1]!
		expect(lastCell.snap!.hourBucket).toBe(END)
		for (const c of cells) if (c.snap) expect(c.snap.hourBucket).toBeLessThanOrEqual(c.t)
	})

	it('starts "all" at the first snapshot and leaves a gap as empty cells', () => {
		const snaps = [snap(END - 60 * DAY), snap(END - 59 * DAY), ...series(5)]
		const cells = chartGrid(snaps, 'all', NOW)
		expect(cells[0]!.snap?.hourBucket).toBe(END - 60 * DAY)
		expect(cells.filter((c) => !c.snap).length).toBeGreaterThan(cells.length * 0.8)
		expect(chartGrid([], '30d', NOW)).toEqual([])
		expect(chartGrid([snap(END)], 'all', NOW).filter((c) => c.snap)).toHaveLength(1)
	})
})
