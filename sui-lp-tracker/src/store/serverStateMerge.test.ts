import { describe, expect, it } from 'vitest'
import type { OpenPosition, PositionEvent } from '@/types'
import { mergeServerPositions, positionsMissingHistory } from './serverStateMerge'

const pos = (over: Partial<OpenPosition>): OpenPosition =>
	({ id: 'a', protocol: 'cetus', currentValueUSD: 100, unclaimedFeeUSD: 0, unclaimedRewardUSD: 0, depositedUSD: Number.NaN, pnlUSD: Number.NaN, ...over }) as OpenPosition
const ev = (timestamp: number) => ({ id: `e${timestamp}`, timestamp }) as PositionEvent

describe('server state merge', () => {
	it('takes the server row when its history is at least as recent', () => {
		const r = mergeServerPositions({
			server: [pos({ depositedUSD: 90, pnlUSD: 10 })],
			serverEvents: { a: [ev(5)] },
			local: [pos({ depositedUSD: 80, pnlUSD: 1 })],
			localEvents: { a: [ev(5)] },
		})
		expect(r.positions[0]).toMatchObject({ depositedUSD: 90, pnlUSD: 10 })
		expect(r.events.a).toHaveLength(1)
	})

	it('keeps history this browser saw first, on fresh server values', () => {
		const r = mergeServerPositions({
			server: [pos({ currentValueUSD: 104, depositedUSD: 90, lifetimeEarningsUSD: 0 })],
			serverEvents: { a: [ev(5)] },
			local: [pos({ depositedUSD: 100, pnlUSD: 20, lifetimeEarningsUSD: 20 })],
			localEvents: { a: [ev(5), ev(9)] },
		})
		expect(r.positions[0]).toMatchObject({ currentValueUSD: 104, depositedUSD: 100, lifetimeEarningsUSD: 20, pnlUSD: 24, pnlPct: 24 })
		expect(r.events.a).toHaveLength(2)
	})

	it('uses saved local history when the server has none, and reports rows nobody knows', () => {
		const r = mergeServerPositions({
			server: [pos({}), pos({ id: 'b' }), pos({ id: 'v', cetusVault: {} as OpenPosition['cetusVault'] }), pos({ id: 'u', protocol: 'unsupported' })],
			serverEvents: {},
			local: [pos({ depositedUSD: 100, pnlUSD: 0 })],
			localEvents: {},
		})
		expect(r.positions[0]!.depositedUSD).toBe(100)
		expect(positionsMissingHistory(r.positions).map((p) => p.id)).toEqual(['b'])
	})
})
