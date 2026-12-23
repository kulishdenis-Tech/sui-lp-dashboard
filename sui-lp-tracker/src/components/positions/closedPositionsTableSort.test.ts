import { describe, expect, it } from 'vitest'
import type { ClosedPosition } from '@/types'
import { sortClosedPositionsSlice, unknownPnlNote } from '@/components/positions/closedPositionsTableSort'

const row = (id: string, pnlUSD: number) => ({ id, pnlUSD }) as ClosedPosition
const list = [row('a', 5), row('x', NaN), row('b', -3), row('c', 9), row('y', NaN)]

describe('closed positions table', () => {
	it('keeps rows without a value last in both directions', () => {
		const ids = (dir: 'asc' | 'desc') => sortClosedPositionsSlice(list, { key: 'pnl', dir }).map((r) => r.id).join('')
		expect(ids('desc')).toBe('cabxy')
		expect(ids('asc')).toBe('bacxy')
	})

	it('says how many rows the totals leave out', () => {
		expect(unknownPnlNote(list)).toMatch(/3 of 5 positions. 2 have/)
		expect(unknownPnlNote([row('a', 1)])).toBeNull()
	})
})
