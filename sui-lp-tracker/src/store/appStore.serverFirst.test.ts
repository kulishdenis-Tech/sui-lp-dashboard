import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { NetWorthSnapshot, OpenPosition } from '@/types'
import type { PortfolioStateSnapshot } from '@/store/portfolioStateCache'

const server = vi.fn<() => Promise<PortfolioStateSnapshot | null>>()
const chainReads = vi.fn()
const closedOnServer = vi.fn<() => unknown>(() => null)
vi.mock('@/store/portfolioStateCache', async (original) => ({
	...(await original<typeof import('@/store/portfolioStateCache')>()),
	fetchSharedServerState: () => server(),
}))
// Any chain loader means "live scan"; none of them may answer in a test.
vi.mock('@/store/appStoreLoaders', async (original) =>
	Object.fromEntries(
		Object.keys(await original<object>()).map((name) => [
			name,
			async () => {
				chainReads(name)
				throw new Error('offline')
			},
		]),
	),
)
vi.mock('@/services/serverLpHistoryApi', async (original) => ({
	...(await original<object>()),
	fetchServerLpHistory: async () => closedOnServer(),
}))

import { hydratePortfolioFromCache, useAppStore } from '@/store/appStore'

let n = 0
const nextWallet = () => `0x${String(++n).padStart(64, '0')}`
const position = (over: Partial<OpenPosition> = {}): OpenPosition =>
	({ id: 'p1', protocol: 'cetus', liquidity: '10', currentValueUSD: 100, depositedUSD: 90, pnlUSD: 10, unclaimedFeeUSD: 1, unclaimedRewardUSD: 0, ...over }) as OpenPosition

function state(ageMs: number, over: Partial<PortfolioStateSnapshot> = {}): PortfolioStateSnapshot {
	const at = Date.now() - ageMs
	return {
		id: 'x', schema: 1, savedAt: at, ageMs,
		tokenBalances: [], balancesLastUpdated: at, openPositions: [position()], positionsLastUpdated: at,
		lendingSnapshot: null, naviSnapshot: null, currentSnapshot: null, suilendSnapshot: null, scallopSnapshot: null,
		lendingLastUpdated: at, netWorth: { totalUSD: 100 } as unknown as NetWorthSnapshot,
		lpInventoryIncomplete: false, lpInventoryIncompleteReason: null, eventsById: {}, ...over,
	}
}

describe('loadAll: server state first', () => {
	beforeEach(() => {
		server.mockReset()
		chainReads.mockReset()
		useAppStore.setState({ manualViewAddress: null })
	})

	// First: painting from a cache only happens in a store that has no wallet yet.
	it('a first paint from the server state still gets its history events and the source', async () => {
		const wallet = nextWallet()
		const first = state(30_000, { eventsById: { p1: [{ id: 'e1', timestamp: 5 }] } as unknown as PortfolioStateSnapshot['eventsById'] })
		server.mockResolvedValue(first)
		expect(await hydratePortfolioFromCache(wallet)).toBe(true)
		await useAppStore.getState().loadAll(wallet)
		const s = useAppStore.getState()
		expect(s.positionEvents.p1).toHaveLength(1)
		expect(s).toMatchObject({ portfolioSource: 'server', isRefreshing: false, walletBalancesStatus: 'ok' })
	})

	it('a fresh server state fills the screen without reading the chain', async () => {
		server.mockResolvedValue(state(60_000))
		await useAppStore.getState().loadAll(nextWallet())
		const s = useAppStore.getState()
		expect(s.openPositions.map((p) => p.id)).toEqual(['p1'])
		expect(s).toMatchObject({ portfolioSource: 'server', isLoadingPositions: false, isLoadingBalances: false, isLoadingLending: false, isRefreshing: false })
		expect(chainReads).not.toHaveBeenCalled()
	})

	it.each([
		['old', () => state(6 * 60_000)],
		['partial', () => state(10_000, { lpInventoryIncomplete: true })],
		['missing', () => null],
	])('%s server state → live scan', async (_name, answer) => {
		server.mockResolvedValue(answer())
		await useAppStore.getState().loadAll(nextWallet())
		expect(useAppStore.getState().portfolioSource).toBe('live')
	})

	it('Refresh always reads the chain', async () => {
		server.mockResolvedValue(state(1_000))
		await useAppStore.getState().loadAll(nextWallet(), { forceRefreshPrices: true })
		expect(server).not.toHaveBeenCalled()
		expect(useAppStore.getState().portfolioSource).toBe('live')
	})

	it('an older or barely newer worker state does not undo a live read', async () => {
		const wallet = nextWallet()
		server.mockResolvedValue(state(60_000))
		await useAppStore.getState().loadAll(wallet)
		const claimed = position({ unclaimedFeeUSD: 0 })
		useAppStore.setState({ openPositions: [claimed], portfolioSource: 'live', positionsLastUpdated: Date.now() - 30_000 })

		server.mockResolvedValue(state(0))
		await useAppStore.getState().loadAll(wallet)
		expect(useAppStore.getState().openPositions[0]!.unclaimedFeeUSD).toBe(0)

		useAppStore.setState({ positionsLastUpdated: Date.now() - 90_000 })
		server.mockResolvedValue(state(0, { openPositions: [position({ unclaimedFeeUSD: 0.2 })] }))
		await useAppStore.getState().loadAll(wallet)
		expect(useAppStore.getState().openPositions[0]!.unclaimedFeeUSD).toBe(0.2)
	})

	it('another wallet never keeps the previous wallet’s rows', async () => {
		server.mockResolvedValue(state(1_000))
		await useAppStore.getState().loadAll(nextWallet())
		server.mockResolvedValue(state(1_000, { openPositions: [position({ id: 'other' })] }))
		await useAppStore.getState().loadAll(nextWallet())
		expect(useAppStore.getState().openPositions.map((p) => p.id)).toEqual(['other'])
		expect(useAppStore.getState().closedPositions).toEqual([])
	})

	it('closed list: a row the server has taken off does not survive as "closed here a minute ago"', async () => {
		const wallet = nextWallet()
		server.mockResolvedValue(state(30_000))
		await useAppStore.getState().loadAll(wallet)
		const row = (positionId: string, position: Record<string, unknown>) => ({ positionId, protocol: 'bluefin', status: 'closed', pair: 'A/B', events: [], position })
		closedOnServer.mockReturnValue({ positions: [row('0xA', {}), row('0xB', {})] })
		await useAppStore.getState().loadClosedPositions(wallet)
		expect(useAppStore.getState().closedPositions.map((p) => p.id)).toEqual(['0xA', '0xB'])
		closedOnServer.mockReturnValue({ positions: [row('0xA', {}), row('0xB', { notOwned: true })] })
		await useAppStore.getState().loadClosedPositions(wallet, { reconcileOnly: true, source: 'server' })
		expect(useAppStore.getState().closedPositions.map((p) => p.id)).toEqual(['0xA'])
	})
})
