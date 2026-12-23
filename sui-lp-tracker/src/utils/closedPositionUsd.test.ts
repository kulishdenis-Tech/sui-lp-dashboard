import { describe, expect, it } from 'vitest'
import { closedFeesUsd, closedUsdGaps, isUnpricedLiquidityEvent } from '@/utils/closedPositionUsd'
import { clientRowToClosedPosition, type ClientLpHistoryPosition } from '@/services/lpHistoryClient'

const ev = (type: string, a: number, b: number, usdA: number | null, usdB: number | null, total?: number | null) => ({
	type, tokenAAmount: a, tokenBAmount: b, valueUsdA: usdA, valueUsdB: usdB, totalValueUSD: total === undefined ? (usdA ?? 0) + (usdB ?? 0) : total,
})
const stored = (events: Record<string, unknown>[], position: Record<string, unknown>): ClientLpHistoryPosition => ({
	id: 'x', positionId: '0x1', protocol: 'bluefin', status: 'closed', pair: 'SUI/USDC', events, position,
	scanPartial: false, openedAt: 1, closedAt: 2, updatedAt: null,
})

describe('closed position USD', () => {
	it('tells a missing price from a zero side', () => {
		expect(isUnpricedLiquidityEvent(ev('add_liquidity', 5, 0, 10, null))).toBe(false)
		expect(isUnpricedLiquidityEvent(ev('add_liquidity', 3268, 21.7, null, 106.1))).toBe(true)
		expect(isUnpricedLiquidityEvent(ev('add_liquidity', 3268, 21.7, null, null, 200))).toBe(false)
		expect(isUnpricedLiquidityEvent(ev('add_liquidity', 3268, 21.7, null, null, null))).toBe(true)
		expect(isUnpricedLiquidityEvent(ev('add_liquidity', 0, 0, null, null, null))).toBe(false)
	})

	it('needs a priced deposit and a priced withdrawal', () => {
		const add = ev('add_liquidity', 1, 1, 2, 3)
		const remove = ev('remove_liquidity', 1, 1, 2, 3)
		expect(closedUsdGaps([add, remove])).toEqual({ deposit: false, exit: false })
		expect(closedUsdGaps([remove])).toEqual({ deposit: true, exit: false })
		expect(closedUsdGaps([add])).toEqual({ deposit: false, exit: true })
	})

	it('reports collected fees as unknown only when none has a price', () => {
		expect(closedFeesUsd([])).toBe(0)
		expect(closedFeesUsd([{ type: 'collect_fee', feeAmountA: 4, totalValueUSD: null }])).toBeNaN()
		expect(closedFeesUsd([{ type: 'collect_fee', feeAmountA: 4, totalValueUSD: 3 }, { type: 'collect_reward', rewardAmount: 1, totalValueUSD: 0 }])).toBe(3)
	})

	it('shows a stored $0 row and a deposit-less "profit" as unknown', () => {
		const zero = clientRowToClosedPosition(stored(
			[ev('add_liquidity', 22831, 68846, null, null, null), ev('remove_liquidity', 40000, 100, null, null, null)],
			{ depositedUSD: 0, pnlUSD: 0, pnlPct: 0, closedValueUSD: 0, totalFeesCollectedUSD: 12 },
		))!
		expect([zero.depositedUSD, zero.pnlUSD, zero.pnlPct, zero.closedValueUSD]).toEqual([NaN, NaN, NaN, NaN])
		expect(zero.totalFeesCollectedUSD).toBe(12)
		const profit = clientRowToClosedPosition(stored([ev('remove_liquidity', 1, 1, 5000, 4610)], { depositedUSD: 0, pnlUSD: 9610.09 }))!
		expect(profit.pnlUSD).toBeNaN()
		const good = clientRowToClosedPosition(stored([ev('add_liquidity', 1, 1, 60, 40), ev('remove_liquidity', 1, 1, 50, 40)], { depositedUSD: 100, pnlUSD: -10, pnlPct: -10 }))!
		expect([good.depositedUSD, good.pnlUSD]).toEqual([100, -10])
		expect(clientRowToClosedPosition(stored([ev('remove_liquidity', 1, 1, 50, 40)], { notOwned: true }))).toBeNull()
	})
})
