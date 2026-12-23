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
})
