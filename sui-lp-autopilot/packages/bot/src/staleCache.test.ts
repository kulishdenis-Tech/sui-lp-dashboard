import { describe, expect, it, vi } from 'vitest'
import { createStaleCache } from './staleCache.js'

function setup() {
	let clock = 0
	const cache = createStaleCache<number[]>({ freshMs: 60, maxMs: 900, now: () => clock })
	return { cache, at: (ms: number) => (clock = ms) }
}

describe('stale cache', () => {
	it('serves a fresh list without reading again', async () => {
		const { cache, at } = setup()
		const load = vi.fn(async () => [1])
		await cache.get('dlmm', load)
		at(60)
		expect(await cache.get('dlmm', load)).toEqual({ value: [1], ageMs: 60 })
		expect(load).toHaveBeenCalledTimes(1)
	})

	it('serves an older list at once and refreshes it behind', async () => {
		const { cache, at } = setup()
		await cache.get('dlmm', async () => [1])
		at(300)
		expect(await cache.get('dlmm', async () => [2])).toEqual({ value: [1], ageMs: 300 })
		await new Promise((r) => setTimeout(r, 0))
		expect(await cache.get('dlmm', async () => [3])).toEqual({ value: [2], ageMs: 0 })
	})

	it('waits for a new read once the list is too old', async () => {
		const { cache, at } = setup()
		await cache.get('dlmm', async () => [1])
		at(901)
		expect((await cache.get('dlmm', async () => [2])).value).toEqual([2])
	})

	it('shares one read between callers and keeps protocols apart', async () => {
		const { cache } = setup()
		const load = vi.fn(async () => [1])
		await Promise.all([cache.get('dlmm', load), cache.get('dlmm', load)])
		expect(load).toHaveBeenCalledTimes(1)
		expect((await cache.get('clmm', async () => [9])).value).toEqual([9])
	})

	it('does not keep an empty answer and does not hide a failure', async () => {
		const { cache } = setup()
		const filled = (v: number[]) => v.length > 0
		await cache.get('dlmm', async () => [], filled)
		expect((await cache.get('dlmm', async () => [4], filled)).value).toEqual([4])
		await expect(cache.get('clmm', async () => Promise.reject(new Error('down')))).rejects.toThrow('down')
	})

	it('keeps the old list when a background refresh fails', async () => {
		const { cache, at } = setup()
		await cache.get('dlmm', async () => [1])
		at(300)
		await cache.get('dlmm', async () => Promise.reject(new Error('down')))
		await new Promise((r) => setTimeout(r, 0))
		expect((await cache.get('dlmm', async () => [2])).value).toEqual([1])
	})
})
