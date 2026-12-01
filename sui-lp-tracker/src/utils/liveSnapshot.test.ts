import { describe, expect, it } from 'vitest'
import { withLiveEndpoint } from '@/utils/liveSnapshot'
import { analyzeValueChangeForRange } from '@/pages/overviewLab/overviewMetrics'
import type { PortfolioSnapshot } from '@/services/portfolioSnapshotIdb'

const H = 3_600_000
function snap(ts: number, totalUSD: number, id = `s${ts}`): PortfolioSnapshot {
	return {
		id,
		walletAddr: '0xabc',
		hourBucket: ts,
		ts,
		lpUSD: 0,
		aftermathUSD: 0,
		lendingNetUSD: 0,
		walletUSD: totalUSD,
		totalUSD,
		incomplete: false,
	} as PortfolioSnapshot
}

describe('withLiveEndpoint', () => {
	const now = 1_800_000_000_000
	const stored = [snap(now - 24 * H, 100_000), snap(now - 6 * H, 101_000), snap(now - 5 * H, 100_240)]

	it('24h delta uses the live value, not the stale last snapshot', () => {
		const stale = analyzeValueChangeForRange(stored, '24h', now)
		const live = snap(now - 600_000, 106_000, 'live')
		const fresh = analyzeValueChangeForRange(withLiveEndpoint(stored, live, now), '24h', now)
		expect(stale.ok && stale.change.abs).toBe(240)
		expect(fresh.ok && fresh.change.abs).toBe(6000)
	})

	it('ignores missing or incomplete live data', () => {
		expect(withLiveEndpoint(stored, null, now)).toBe(stored)
		expect(withLiveEndpoint(stored, { ...snap(now, 1), incomplete: true }, now)).toBe(stored)
	})
})
