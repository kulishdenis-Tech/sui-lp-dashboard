import { beforeAll, describe, expect, it } from 'vitest'
import { loadPortfolioState, savePortfolioState } from '@/store/portfolioStateCache'
import { hydratePortfolioFromCache, useAppStore } from '@/store/appStore'

const ADDR = '0x925efc0000000000000000000000000000000000000000000000000000644b9'

const base = {
	tokenBalances: [],
	balancesLastUpdated: 111,
	openPositions: [],
	positionsLastUpdated: 222,
	lendingSnapshot: null,
	naviSnapshot: null,
	currentSnapshot: null,
	suilendSnapshot: null,
	scallopSnapshot: null,
	lendingLastUpdated: 333,
	netWorth: { totalUSD: 1234 } as never,
	lpInventoryIncomplete: false,
	lpInventoryIncompleteReason: null,
}

describe('portfolio state cache', () => {
	beforeAll(() => {
		;(globalThis as { __SUI_LP_MEMORY_IDB__?: boolean }).__SUI_LP_MEMORY_IDB__ = true
	})

	it('round-trips and misses for unknown wallets', async () => {
		await savePortfolioState(ADDR, base)
		const row = await loadPortfolioState(ADDR)
		expect(row?.positionsLastUpdated).toBe(222)
		expect(await loadPortfolioState('0x1')).toBeNull()
	})

	it('hydrates an empty store with original timestamps, once', async () => {
		useAppStore.getState().clearPortfolio()
		await savePortfolioState(ADDR, base)
		expect(await hydratePortfolioFromCache(ADDR)).toBe(true)
		const s = useAppStore.getState()
		expect(s.netWorth).toEqual({ totalUSD: 1234 })
		expect(s.positionsLastUpdated).toBe(222)
		expect(s.walletBalancesStatus).toBe('stale')
		// store now has data → no second hydrate
		expect(await hydratePortfolioFromCache(ADDR)).toBe(false)
	})
})
