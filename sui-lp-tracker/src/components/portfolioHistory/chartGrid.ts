/**
 * Even time grid for the history chart.
 *
 * The chart library spaces points by index, not by time. Raw snapshots are 15 min apart in the last
 * days and 1–4 h apart before, so "30d" gave the last week more than half of the width, and on a phone
 * (0.5 px per point at least) it could not show more than about 6 days at all. On an even grid that
 * covers the whole period, 24h is 24 hours, 7d is 7 days and 30d is 30 days, on any screen.
 */
import type { PortfolioSnapshot } from '@/services/portfolioSnapshotIdb'

const MIN = 60_000
const HOUR = 60 * MIN
const DAY = 24 * HOUR
const BUCKET_MS = 15 * MIN

export const CHART_RANGE_MS = { '24h': DAY, '7d': 7 * DAY, '30d': 30 * DAY, all: 0 } as const

const STEPS_MS = [BUCKET_MS, 30 * MIN, HOUR, 2 * HOUR, 4 * HOUR, 8 * HOUR, DAY, 2 * DAY, 7 * DAY]
/** Fits a phone-width plot at the library's 0.5 px minimum. */
const MAX_POINTS = 400

export type GridCell = {
	/** Grid time, ms. */
	t: number
	/** Newest snapshot of the step that ends at `t`; null where nothing was recorded. */
	snap: PortfolioSnapshot | null
}

const bucketOf = (s: PortfolioSnapshot) => s.hourBucket || s.ts

/** Cells from the start of the period to now. `snaps` are chartable snapshots, oldest first. */
export function chartGrid(
	snaps: readonly PortfolioSnapshot[],
	range: keyof typeof CHART_RANGE_MS,
	now = Date.now(),
): GridCell[] {
	if (snaps.length === 0) return []
	const last = bucketOf(snaps[snaps.length - 1]!)
	const end = Math.max(Math.floor(now / BUCKET_MS) * BUCKET_MS, last)
	const span = CHART_RANGE_MS[range] || Math.max(BUCKET_MS, end - bucketOf(snaps[0]!))
	const step = STEPS_MS.find((s) => span / s <= MAX_POINTS) ?? STEPS_MS[STEPS_MS.length - 1]!
	const count = Math.ceil(span / step)
	const cells: GridCell[] = []
	for (let k = count; k >= 0; k--) cells.push({ t: end - k * step, snap: null })
	for (const s of snaps) {
		const k = Math.floor((end - bucketOf(s)) / step)
		if (k >= 0 && k <= count) cells[count - k]!.snap = s
	}
	return cells
}
