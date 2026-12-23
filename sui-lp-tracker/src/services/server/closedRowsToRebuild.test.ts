import { describe, expect, it } from 'vitest'
import { closedRowsToRebuild, CLOSED_PARSER_VERSION } from '@/services/server/syncLpHistory'

const ev = (type: string, usd: number | null, amount = 10) => ({ type, tokenAAmount: amount, tokenBAmount: 0, totalValueUSD: usd })
const row = (positionId: string, events: Record<string, unknown>[], position: Record<string, unknown> = {}, closedAt = 0) => ({
	positionId, protocol: 'cetus', events, position: { parserV: CLOSED_PARSER_VERSION, pnlUSD: 1, ...position }, closedAt,
})
const add = ev('add_liquidity', 62.07)
const remove = ev('remove_liquidity', 11.78)
const close = { type: 'close_position', tokenAAmount: 0, tokenBAmount: 0, totalValueUSD: null }

describe('closedRowsToRebuild', () => {
	it('picks rows whose deposit or withdrawal is missing or unpriced, and leaves complete ones', () => {
		expect(
			closedRowsToRebuild([
				row('0xAA', [add, close]),
				row('0xbb', [add, remove, close]),
				row('0xcc', [ev('add_liquidity', null), remove]),
				row('0xdd', [add, ev('remove_liquidity', 0)]),
				row('0xee', [remove, close]),
			]),
		).toEqual(['0xaa', '0xcc', '0xdd', '0xee'])
	})

	it('repairs a priced row without PnL', () => {
		expect(closedRowsToRebuild([row('0x01', [add, remove], { pnlUSD: null }), row('0x02', [add, remove])])).toEqual(['0x01'])
	})

	it('takes the least-tried and newest first, stops after five attempts, and starts over for a new parser', () => {
		const bad = [ev('add_liquidity', null), remove]
		expect(
			closedRowsToRebuild([
				row('0x01', bad, { repairs: 5 }),
				row('0x02', bad, { repairs: 2 }, 900),
				row('0x03', bad, {}, 100),
				row('0x04', bad, {}, 500),
				row('0x05', bad, { repairs: 5, parserV: CLOSED_PARSER_VERSION - 1 }, 300),
				row('0x06', bad, { notOwned: true }, 999),
			]),
		).toEqual(['0x04', '0x05', '0x03', '0x02'])
	})
})
