import { describe, expect, it } from 'vitest'
import type { PortfolioSnapshot } from '@/services/portfolioSnapshotIdb'
import { packSnapshots, SNAPSHOT_BUCKET_MS, thinSnapshots, unpackSnapshots } from './snapshotCodec'

const W = '0x' + 'a'.repeat(64)
const NOW = 2_000_000 * SNAPSHOT_BUCKET_MS
const snap = (ageMs: number, over: Partial<PortfolioSnapshot> = {}): PortfolioSnapshot => {
	const hourBucket = Math.floor((NOW - ageMs) / SNAPSHOT_BUCKET_MS) * SNAPSHOT_BUCKET_MS
	return {
		id: `${W}|${hourBucket}`,
		walletAddr: W,
		hourBucket,
		ts: hourBucket + 1234,
		lpUSD: 10.123,
		aftermathUSD: 0,
		lendingNetUSD: -5.5,
		walletUSD: 1,
		totalUSD: 5.62,
		incomplete: false,
		...over,
	}
}

describe('snapshotCodec', () => {
	it('round-trips values, time and completeness', () => {
		const rows = [snap(3 * SNAPSHOT_BUCKET_MS), snap(2 * SNAPSHOT_BUCKET_MS, { incomplete: true }), snap(0, { incomplete: undefined })]
		const back = unpackSnapshots(JSON.parse(JSON.stringify(packSnapshots(W, rows))))!
		expect(back.map((s) => [s.id, s.ts])).toEqual(rows.map((s) => [s.id, s.ts]))
		expect(back[0]).toMatchObject({ lpUSD: 10.12, lendingNetUSD: -5.5, incomplete: false })
		expect(back[1]!.incomplete).toBe(true)
		expect('incomplete' in back[2]!).toBe(false)
	})

	it('rejects other formats and skips broken rows', () => {
		expect(unpackSnapshots({ snapshots: [] })).toBeNull()
		expect(unpackSnapshots({ v: 2, wallet: W, rows: [[1, 2], [1, 0, 0, 0, 0, 0, 5, 0]] })).toHaveLength(1)
	})

	it('keeps recent detail, thins old points and prefers complete ones', () => {
		const day = 24 * 3600_000
		const all: PortfolioSnapshot[] = []
		for (let age = 60 * day; age >= 0; age -= SNAPSHOT_BUCKET_MS) all.push(snap(age))
		const thin = thinSnapshots(all, NOW)
		const recent = (l: PortfolioSnapshot[]) => l.filter((s) => NOW - s.ts <= 7 * day).length
		expect(recent(thin)).toBe(recent(all))
		expect(thin.length).toBeLessThan(all.length / 3)
		// No hole larger than the thinning step.
		const gaps = thin.slice(1).map((s, i) => s.ts - thin[i]!.ts)
		expect(Math.max(...gaps)).toBeLessThanOrEqual(8 * 3600_000)
		const hour = Math.floor((NOW - 20 * day) / 3600_000) * 3600_000
		const at = (m: number, incomplete: boolean) => ({ ...snap(0), ts: hour + m * 60_000, hourBucket: hour + m * 60_000, incomplete })
		expect(thinSnapshots([at(0, false), at(15, true)], NOW)).toEqual([at(0, false)])
	})
})
