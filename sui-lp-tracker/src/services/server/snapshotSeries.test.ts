import { describe, expect, it, vi } from 'vitest'

vi.mock('../../../api/_lib/supabaseSnapshots.js', () => ({ getSnapshotsForWallet: vi.fn() }))

import { createSnapshotSeries } from '../../../api/_lib/snapshotSeries'
import type { ClientPortfolioSnapshot } from '../../../api/_lib/supabaseAdmin'

const row = (ts: number, totalUSD = 1): ClientPortfolioSnapshot => ({
	id: `w|${ts}`, walletAddr: 'w', hourBucket: ts, ts, lpUSD: 0, aftermathUSD: 0, lendingNetUSD: 0, walletUSD: 0, totalUSD,
})
const H = 3600_000

describe('snapshotSeries', () => {
	it('reads everything once, then only the recent rows, merging rewrites', async () => {
		let now = 1000 * H
		const read = vi.fn(async (_w: string, from: number) =>
			from === 0 ? [row(900 * H), row(999 * H, 5)] : [row(999 * H, 6), row(1000 * H, 7)],
		)
		const s = createSnapshotSeries(read, () => now)
		expect(await s.get('W')).toHaveLength(2)
		expect(await s.get('w')).toHaveLength(2)
		expect(read).toHaveBeenCalledTimes(1)
		now += 60_000
		const rows = await s.get('w')
		expect(read).toHaveBeenLastCalledWith('w', 997 * H)
		expect(rows.map((r) => r.totalUSD)).toEqual([1, 6, 7])
	})

	it('shares one read between parallel requests and survives a database error', async () => {
		let now = 1000 * H
		let fail = false
		const read = vi.fn(async () => {
			if (fail) throw new Error('down')
			return [row(999 * H)]
		})
		const s = createSnapshotSeries(read, () => now)
		await Promise.all([s.get('w'), s.get('w')])
		expect(read).toHaveBeenCalledTimes(1)
		fail = true
		now += 60_000
		expect(await s.get('w')).toHaveLength(1)
	})
})
