import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import {
	buildPortfolioState,
	portfolioStateSkipReason,
	readPortfolioStateCache,
	writePortfolioStateCache,
} from '@/services/server/portfolioStateServer'
import { fetchServerPortfolioState, PORTFOLIO_STATE_SCHEMA } from '@/store/portfolioStateCache'
import type { PortfolioSnapshotResult } from '@/services/server/loadPortfolioSnapshot'

const W = '0x925efc0000000000000000000000000000000000000000000000000000644b9'
const lend = (net: number, hf: number | null) => ({
	supplies: [],
	borrows: [],
	totalSuppliedUSD: net,
	totalBorrowedUSD: 0,
	netValueUSD: net,
	healthFactor: hf,
	rewardsToClaim: [],
	protocol: 'X',
})
const full = (over: Partial<PortfolioSnapshotResult> = {}): PortfolioSnapshotResult =>
	({
		snapshot: { totalUSD: 100 } as never,
		incomplete: false,
		lpSources: [],
		lendingSources: [],
		preservePreviousIfIncomplete: false,
		positions: [],
		current: lend(0, null) as never,
		raw: {
			tokenBalances: [],
			lending: lend(50, 1.5),
			navi: lend(10, 2),
			current: lend(0, null),
			suilend: lend(0, null),
			scallop: lend(0, null),
			walletVisibleUSD: 5,
		},
		...over,
	}) as PortfolioSnapshotResult

describe('server portfolio state', () => {
	it('builds client-shaped state with merged lending + min HF', () => {
		const st = buildPortfolioState(W, { full: full(), positions: [] }, 1000)!
		expect(st.schema).toBe(PORTFOLIO_STATE_SCHEMA)
		expect(st.savedAt).toBe(1000)
		expect(st.id).toBe(W)
		expect(st.lendingSnapshot?.netValueUSD).toBe(50)
		expect(st.netWorth).not.toBeNull()
	})

	it('seeds from an incomplete load only when allowed, flagged incomplete', () => {
		const st = buildPortfolioState(W, { full: full({ incomplete: true }), positions: [] }, 1, true)
		expect(st?.lpInventoryIncomplete).toBe(true)
		expect(portfolioStateSkipReason(full({ incomplete: true }))).toBe('incomplete')
		expect(portfolioStateSkipReason(full({}))).toBeNull()
	})

	it('refuses incomplete loads (never overwrite good state with partial)', () => {
		expect(buildPortfolioState(W, { full: full({ incomplete: true }), positions: [] })).toBeNull()
		expect(buildPortfolioState(W, { full: full({ snapshot: null }), positions: [] })).toBeNull()
	})

	it('round-trips the cache file atomically', () => {
		const file = path.join(mkdtempSync(path.join(tmpdir(), 'ps-')), 'portfolio-state-cache.json')
		const st = buildPortfolioState(W, { full: full(), positions: [] })!
		writePortfolioStateCache(file, { version: 1, updatedAt: 1, wallets: { [W]: st } })
		expect(readPortfolioStateCache(file).wallets[W]?.id).toBe(W)
	})

	it('serializes bigint rawBalance and the client revives it', async () => {
		const file = path.join(mkdtempSync(path.join(tmpdir(), 'ps-')), 'portfolio-state-cache.json')
		const f = full()
		f.raw!.tokenBalances = [{ coinType: '0x2::sui::SUI', rawBalance: 12345678901234567890n }] as never
		const st = buildPortfolioState(W, { full: f, positions: [] }, Date.now())!
		writePortfolioStateCache(file, { version: 1, updatedAt: 1, wallets: { [W]: st } })
		const back = readPortfolioStateCache(file).wallets[W]!
		const res = (async () => new Response(JSON.stringify(back), { status: 200 })) as typeof fetch
		const got = await fetchServerPortfolioState(W, res)
		expect(got?.tokenBalances[0].rawBalance).toBe(12345678901234567890n)
	})

	it('client fetch fallback validates schema and tolerates errors', async () => {
		const st = buildPortfolioState(W, { full: full(), positions: [] }, Date.now())!
		const ok = (async () => new Response(JSON.stringify(st), { status: 200 })) as typeof fetch
		expect((await fetchServerPortfolioState(W, ok))?.id).toBe(W)
		const bad = (async () =>
			new Response(JSON.stringify({ ...st, schema: 99 }), { status: 200 })) as typeof fetch
		expect(await fetchServerPortfolioState(W, bad)).toBeNull()
		const err = (async () => {
			throw new Error('net')
		}) as typeof fetch
		expect(await fetchServerPortfolioState(W, err)).toBeNull()
	})
})
