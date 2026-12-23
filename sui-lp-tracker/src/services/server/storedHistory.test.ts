import { describe, expect, it, vi } from 'vitest'

const enrich = vi.fn(async (_p: unknown, events: unknown[]) => ({
	merged: { depositedUSD: 100, lifetimeEarningsUSD: 7 },
	events,
	historyPartial: false,
}))
vi.mock('@/services/enrichment', () => ({
	enrichBluefinOpenPositionWithEvents: (p: unknown, e: unknown[]) => enrich(p, e),
}))

import { createStoredHistory } from './storedHistory'
import type { OpenPosition } from '@/types'

const pos = (id: string, over: Partial<OpenPosition> = {}) =>
	({ id, protocol: 'cetus', pair: 'A/B', depositedUSD: Number.NaN, ...over }) as OpenPosition
const row = (positionId: string, events: unknown[] = [{ id: 'e1' }]) => ({ positionId, events, scanPartial: false })

describe('stored LP history', () => {
	it('fills history from stored events and leaves vaults and unknown rows alone', async () => {
		const withHistory = createStoredHistory(async () => [row('0xA'), row('0xV')])
		const r = await withHistory('w', [
			pos('0xa'),
			pos('0xv', { cetusVault: {} as OpenPosition['cetusVault'] }),
			pos('0xnew'),
			pos('0xu', { protocol: 'unsupported' }),
		])
		expect(r.positions[0]).toMatchObject({ depositedUSD: 100, lifetimeEarningsUSD: 7 })
		expect(r.positions.slice(1).every((p) => Number.isNaN(p.depositedUSD))).toBe(true)
		expect(Object.keys(r.eventsById)).toEqual(['0xa'])
	})

	it('re-reads the store every 10 min, sooner for a new position, and keeps rows on failure', async () => {
		let now = 0
		let fail = false
		const read = vi.fn(async () => {
			if (fail) throw new Error('down')
			return [row('0xa')]
		})
		const withHistory = createStoredHistory(read, () => now)
		await withHistory('w', [pos('0xa')])
		now = 5 * 60_000
		await withHistory('w', [pos('0xa')])
		expect(read).toHaveBeenCalledTimes(1)
		await withHistory('w', [pos('0xa'), pos('0xb')])
		expect(read).toHaveBeenCalledTimes(2)
		fail = true
		now += 11 * 60_000
		const r = await withHistory('w', [pos('0xa')])
		expect(read).toHaveBeenCalledTimes(3)
		expect(r.positions[0]!.depositedUSD).toBe(100)
	})
})
