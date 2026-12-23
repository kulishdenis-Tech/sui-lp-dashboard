import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { OpenPosition, PositionEvent } from '@/types'

const queryEvents = vi.fn()
vi.mock('@/services/suiClient', () => ({
	suiClient: { queryEvents: (a: unknown) => queryEvents(a), getCoinMetadata: async () => ({ decimals: 9 }) },
}))
const enrich = vi.fn(async (_p: OpenPosition, events: PositionEvent[]) => ({ merged: { depositedUSD: 7 }, events, historyPartial: false }))
vi.mock('@/services/enrichment', () => ({
	enrichBluefinOpenPositionWithEvents: (...a: [OpenPosition, PositionEvent[]]) => enrich(...a),
}))

import { readNewPositionHistory } from './newPositionHistory'
import { clearSenderWindowCache } from './querySenderMoveEvents'

const POS = '0x' + 'c'.repeat(64)
const PKG = '0x1eabed72c53feb3805120a081dc15963c204dc8d091542592abaf7a35689b2fb'
const add = (position: string) => ({
	type: `${PKG}::pool::AddLiquidityV2Event`,
	parsedJson: { position, pool: '0x9', amount_a: '1000000', amount_b: '3000000000', liquidity: '5' },
	id: { txDigest: 'Dg', eventSeq: '1' },
	timestampMs: String(Date.now() - 60_000),
})
const position = (over: Partial<OpenPosition> = {}) =>
	({ id: POS, protocol: 'cetus', tokenADecimals: 9, tokenBDecimals: 6, cetusOriginalDecimalsA: 6, cetusOriginalDecimalsB: 9, cetusSwapped: true, ...over }) as OpenPosition

describe('readNewPositionHistory', () => {
	beforeEach(() => {
		queryEvents.mockReset()
		enrich.mockClear()
		clearSenderWindowCache()
	})

	it('finds the deposit in the wallet’s latest events, in display order, with one request', async () => {
		queryEvents.mockResolvedValue({ data: [add('0x' + 'd'.repeat(64)), add(POS)], hasNextPage: false, nextCursor: null })
		const rows = await readNewPositionHistory('0x1', [position()])
		expect(queryEvents).toHaveBeenCalledTimes(1)
		expect(rows).toHaveLength(1)
		expect(rows[0]).toMatchObject({ id: POS, merged: { depositedUSD: 7 } })
		expect(rows[0]!.events).toHaveLength(1)
		expect(rows[0]!.events[0]).toMatchObject({ type: 'add_liquidity', tokenAAmount: 3, tokenBAmount: 1 })
	})

	it('no deposit in the window → no guess about the cost basis', async () => {
		queryEvents.mockResolvedValue({ data: [], hasNextPage: false, nextCursor: null })
		expect(await readNewPositionHistory('0x1', [position()])).toEqual([])
		expect(enrich).not.toHaveBeenCalled()
	})

	it('chain not readable → nothing, and no heavier scan', async () => {
		queryEvents.mockRejectedValue(new Error('down'))
		expect(await readNewPositionHistory('0x1', [position()])).toEqual([])
		expect(queryEvents).toHaveBeenCalledTimes(1)
	})
})
