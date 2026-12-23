import { beforeEach, describe, expect, it, vi } from 'vitest'

const fetchPacked = vi.fn()
vi.mock('@/services/serverSnapshotsApi', () => ({
	fetchPackedSnapshots: (w: string, since?: number) => fetchPacked(w, since),
}))

import { _resetSnapshotHistoryForTests, loadSnapshotHistory, peekSnapshotHistory } from './snapshotHistoryClient'
import type { PortfolioSnapshot } from '@/services/portfolioSnapshotIdb'

const W = '0x' + 'b'.repeat(64)
const B = 900_000
const NOW = 2_000_000 * B
const row = (n: number, totalUSD = 10): PortfolioSnapshot => ({
	id: `${W}|${NOW - n * B}`, walletAddr: W, hourBucket: NOW - n * B, ts: NOW - n * B,
	lpUSD: 1, aftermathUSD: 0, lendingNetUSD: 1, walletUSD: 1, totalUSD, incomplete: false,
})

describe('snapshot history client', () => {
	beforeEach(() => {
		;(globalThis as { __SUI_LP_MEMORY_IDB__?: boolean }).__SUI_LP_MEMORY_IDB__ = true
		fetchPacked.mockReset()
		_resetSnapshotHistoryForTests()
	})

	it('loads the whole series once, then only what is new, and restores it after a reload', async () => {
		fetchPacked.mockResolvedValueOnce([row(20), row(10)])
		expect(await loadSnapshotHistory(W, undefined, NOW)).toHaveLength(2)
		expect(fetchPacked).toHaveBeenLastCalledWith(W, undefined)

		expect(await loadSnapshotHistory(W, undefined, NOW + 5_000)).toHaveLength(2)
		expect(fetchPacked).toHaveBeenCalledTimes(1)

		_resetSnapshotHistoryForTests() // page reload
		fetchPacked.mockResolvedValueOnce([row(10, 11), row(1)])
		const saved = vi.fn()
		const rows = await loadSnapshotHistory(W, saved, NOW + 60_000)
		expect(saved.mock.calls[0]![0]).toHaveLength(2)
		expect(fetchPacked).toHaveBeenLastCalledWith(W, NOW - 10 * B - 2 * 3600_000)
		expect(rows!.map((r) => r.ts)).toEqual([row(20).ts, row(10).ts, row(1).ts])
		expect(peekSnapshotHistory(W)).toHaveLength(3)
	})

	it('keeps the last series when the server is away', async () => {
		fetchPacked.mockResolvedValueOnce([row(3)]).mockResolvedValueOnce(null)
		const other = '0x' + 'd'.repeat(64)
		await loadSnapshotHistory(other, undefined, NOW)
		expect(await loadSnapshotHistory(other, undefined, NOW + 60_000)).toHaveLength(1)
		fetchPacked.mockResolvedValueOnce(null)
		expect(await loadSnapshotHistory('0x' + 'c'.repeat(64), undefined, NOW)).toBeNull()
	})
})
