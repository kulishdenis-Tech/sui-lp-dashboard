import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const fetchMock = vi.fn()
vi.stubGlobal('fetch', fetchMock)

import {
	_resetCoingeckoBatchCacheForTests,
	CG_STALE_MAX_MS,
	CG_TTL_MS,
	coingeckoSimpleBatch,
	setCoingeckoStore,
} from '@/services/spotPrice/coingecko24hBatch'
import { coingeckoFileStore } from '@/services/server/coingeckoCacheDisk'

const MIN = 60_000
const ok = (body: unknown) => ({ ok: true, status: 200, json: async () => body })
const fail = (status: number) => ({ ok: false, status, json: async () => ({}) })
const body = { sui: { usd: 1, usd_24h_change: 2 }, deepbook: { usd: 0.02, usd_24h_change: -1 } }

describe('CoinGecko calls', () => {
	beforeEach(() => {
		vi.useFakeTimers({ now: 1_800_000_000_000 })
		vi.stubEnv('COINGECKO_API_KEY', 'test-key')
		_resetCoingeckoBatchCacheForTests()
		fetchMock.mockReset().mockResolvedValue(ok(body))
	})
	afterEach(() => {
		vi.unstubAllEnvs()
		vi.unstubAllGlobals()
		vi.stubGlobal('fetch', fetchMock)
		vi.useRealTimers()
	})

	it('asks once for all known coins, whatever sets the callers want', async () => {
		const [a, b] = await Promise.all([coingeckoSimpleBatch(['sui']), coingeckoSimpleBatch(['deepbook', 'walrus-2'])])
		expect(a).toEqual({ sui: body.sui })
		expect(b).toEqual({ deepbook: body.deepbook }) // no answer for walrus-2: left out, not asked again
		await coingeckoSimpleBatch(['walrus-2', 'suins-2'])
		expect(fetchMock).toHaveBeenCalledTimes(1)
		const url = new URL(fetchMock.mock.calls[0]![0] as string)
		expect(url.searchParams.get('ids')!.split(',')).toEqual(expect.arrayContaining(['sui', 'deepbook', 'walrus-2', 'suins-2']))
	})

	it('a day of reads every 10 seconds stays under 100 calls', async () => {
		for (let t = 0; t < 24 * 60 * MIN; t += 10_000) {
			await coingeckoSimpleBatch(['sui'])
			vi.advanceTimersByTime(10_000)
		}
		expect(fetchMock.mock.calls.length).toBeLessThanOrEqual(96)
	})

	it('a failed refresh keeps the last answer, marked stale, and waits before the next try', async () => {
		await coingeckoSimpleBatch(['sui'])
		vi.advanceTimersByTime(CG_TTL_MS)
		fetchMock.mockReset().mockResolvedValue(fail(500))
		expect((await coingeckoSimpleBatch(['sui'])).sui).toEqual({ ...body.sui, stale: true })
		expect(fetchMock).toHaveBeenCalledTimes(2) // with the key, then without it
		vi.advanceTimersByTime(4 * MIN)
		await coingeckoSimpleBatch(['sui'])
		expect(fetchMock).toHaveBeenCalledTimes(2)
		vi.advanceTimersByTime(MIN)
		await coingeckoSimpleBatch(['sui'])
		expect(fetchMock).toHaveBeenCalledTimes(4)
		vi.advanceTimersByTime(CG_STALE_MAX_MS)
		expect(await coingeckoSimpleBatch(['sui'])).toEqual({})
	})

	it('the spent monthly limit: one try without the key, then 15 minutes of silence', async () => {
		fetchMock.mockImplementation(async (_u: string, i: { headers: Record<string, string> }) =>
			i.headers['x-cg-demo-api-key'] ? fail(429) : ok(body),
		)
		expect((await coingeckoSimpleBatch(['sui'])).sui?.usd).toBe(1)
		vi.advanceTimersByTime(CG_TTL_MS)
		fetchMock.mockReset().mockResolvedValue(fail(429))
		await coingeckoSimpleBatch(['sui'])
		vi.advanceTimersByTime(14 * MIN)
		await coingeckoSimpleBatch(['sui'])
		expect(fetchMock).toHaveBeenCalledTimes(2)
	})

	it('server processes share one answer through the file', async () => {
		const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cg-'))
		const file = path.join(dir, 'coingecko-cache.json')
		setCoingeckoStore(coingeckoFileStore(file))
		await coingeckoSimpleBatch(['sui'])

		_resetCoingeckoBatchCacheForTests() // another process
		setCoingeckoStore(coingeckoFileStore(file))
		vi.advanceTimersByTime(10 * MIN)
		expect((await coingeckoSimpleBatch(['sui'])).sui?.usd).toBe(1)
		expect(fetchMock).toHaveBeenCalledTimes(1)

		// One process has started the refresh: the other uses the last answer meanwhile.
		vi.advanceTimersByTime(5 * MIN)
		const saved = coingeckoFileStore(file).load()!
		coingeckoFileStore(file).save({ ...saved, retryAt: Date.now() + 30_000 })
		expect((await coingeckoSimpleBatch(['sui'])).sui).toMatchObject({ usd: 1, stale: true })
		expect(fetchMock).toHaveBeenCalledTimes(1)

		fs.writeFileSync(file, '{broken')
		expect(coingeckoFileStore(file).load()).toBeNull()
		fs.rmSync(dir, { recursive: true })
	})

	it('the browser reads the server copy and never calls CoinGecko', async () => {
		vi.stubGlobal('window', {})
		const at = Date.now() - 10 * MIN
		fetchMock.mockResolvedValue(ok({ rows: body, at }))
		expect((await coingeckoSimpleBatch(['sui'])).sui?.usd).toBe(1)
		expect(fetchMock.mock.calls.map((c) => c[0])).toEqual(['/api/coingecko'])
		// Its age counts from the server's request.
		vi.advanceTimersByTime(5 * MIN)
		await coingeckoSimpleBatch(['sui'])
		expect(fetchMock).toHaveBeenCalledTimes(2)
	})
})
