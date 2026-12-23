import { describe, expect, it } from 'vitest'
import { closedRowsToRebuild } from '@/services/server/syncLpHistory'

const row = (positionId: string, types: string[], over: Record<string, unknown> = {}, protocol = 'cetus') => ({
	positionId,
	protocol,
	events: types.map((type) => ({ type })),
	position: over,
})

describe('closedRowsToRebuild', () => {
	it('picks Cetus closes that lost their withdrawal, once per parser version', () => {
		expect(
			closedRowsToRebuild([
				row('0xAA', ['add_liquidity', 'close_position']),
				row('0xbb', ['add_liquidity', 'remove_liquidity', 'close_position']),
				row('0xcc', ['add_liquidity', 'close_position'], { parserV: 2 }),
				row('0xdd', ['add_liquidity', 'close_position'], {}, 'bluefin'),
				row('0xee', ['close_position']),
			]),
		).toEqual(['0xaa'])
	})

	it('repairs a row that has every price but no PnL, a limited number of times', () => {
		const events = (addUsd: number | null) => [
			{ type: 'add_liquidity', totalValueUSD: addUsd },
			{ type: 'remove_liquidity', totalValueUSD: 11.78 },
			{ type: 'close_position', totalValueUSD: null },
		]
		const stored = (positionId: string, position: Record<string, unknown>, addUsd: number | null = 62.07) => ({
			positionId, protocol: 'cetus', events: events(addUsd), position: { parserV: 2, ...position },
		})
		expect(
			closedRowsToRebuild([
				stored('0x01', { pnlUSD: null }),
				stored('0x02', { pnlUSD: -49.9 }),
				stored('0x03', { pnlUSD: null }, null),
				stored('0x04', { pnlUSD: null, repairs: 5 }),
			]),
		).toEqual(['0x01'])
	})
})
