import { beforeEach, describe, expect, it, vi } from 'vitest'

const queryEvents = vi.fn()
vi.mock('@/services/suiClient', () => ({ suiClient: { queryEvents: (a: unknown) => queryEvents(a) } }))

import { clearSenderWindowCache, querySenderAndMoveEventTypes } from './querySenderMoveEvents'

const PKG = '0x' + 'a'.repeat(64)
const ADD = `${PKG}::pool::AddLiquidityEvent`
const FEE = `${PKG}::pool::CollectFeeEvent`
const ev = (type: string, sec: number, n = sec) => ({
	type,
	parsedJson: {},
	id: { txDigest: `d${n}`, eventSeq: '0' },
	timestampMs: String(sec * 1000),
})
const page = (data: unknown[], next: string | null = null) => ({ data, hasNextPage: next != null, nextCursor: next })
const typedCalls = () => queryEvents.mock.calls.filter(([a]) => 'SenderAndMoveEventType' in a.query).length

describe('querySenderAndMoveEventTypes', () => {
	beforeEach(() => {
		queryEvents.mockReset()
		clearSenderWindowCache()
	})

	it('a warm scan reads the wallet once and filters by type and cutoff', async () => {
		queryEvents.mockResolvedValueOnce(page([ev(`${ADD}<0x2::sui::SUI>`, 300), ev('0xb::x::Other', 250), ev(FEE, 200), ev(ADD, 90)]))
		const r = await querySenderAndMoveEventTypes('0x1', [ADD, FEE], { stopBeforeTsSec: 100 })
		expect(queryEvents).toHaveBeenCalledTimes(1)
		expect(r).toMatchObject({ via: 'sender', partial: false, emptyTypes: [], byType: { [ADD]: 1, [FEE]: 1 } })
	})

	it('two protocols share one window', async () => {
		queryEvents.mockResolvedValue(page([ev(ADD, 300)]))
		await querySenderAndMoveEventTypes('0x1', [ADD], { stopBeforeTsSec: 100 })
		const second = await querySenderAndMoveEventTypes('0x1', [FEE], { stopBeforeTsSec: 150 })
		expect(queryEvents).toHaveBeenCalledTimes(1)
		expect(second).toMatchObject({ via: 'sender', emptyTypes: [FEE], events: [] })
	})

	it('a caller that needs older events gets its own window', async () => {
		queryEvents.mockResolvedValue(page([ev(ADD, 300)]))
		await querySenderAndMoveEventTypes('0x1', [ADD], { stopBeforeTsSec: 200 })
		await querySenderAndMoveEventTypes('0x1', [ADD], { stopBeforeTsSec: 100 })
		expect(queryEvents).toHaveBeenCalledTimes(2)
	})

	it('a window longer than the page cap falls back to one query per type', async () => {
		let n = 0
		queryEvents.mockImplementation(async (a: { query: Record<string, unknown> }) =>
			'Sender' in a.query ? page([ev('0xb::x::Other', 1000 - n++)], `c${n}`) : page([ev(ADD, 300)]),
		)
		const r = await querySenderAndMoveEventTypes('0x1', [ADD], { stopBeforeTsSec: 100 })
		expect(r).toMatchObject({ via: 'typed', partial: false })
		expect(typedCalls()).toBe(1)
	})

	it('a failed window falls back too, so events are not lost', async () => {
		queryEvents.mockRejectedValueOnce(new Error('down')).mockResolvedValueOnce(page([ev(ADD, 300)]))
		const r = await querySenderAndMoveEventTypes('0x1', [ADD], { stopBeforeTsSec: 100 })
		expect(r.via).toBe('typed')
		expect(r.events).toHaveLength(1)
	})

	it('a first scan (no cutoff) goes type by type', async () => {
		queryEvents.mockResolvedValue(page([ev(ADD, 300)]))
		expect((await querySenderAndMoveEventTypes('0x1', [ADD])).via).toBe('typed')
		expect(typedCalls()).toBe(1)
	})
})
