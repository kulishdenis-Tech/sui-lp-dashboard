import { describe, expect, it } from 'vitest'
import type { LendingSnapshot, OpenPosition } from '@/types'
import { claimableNow } from './claimable'

const multiply = {
	id: 'm', protocol: 'cetus', cetusVault: { provider: 'Current', feeLabel: 'Multiply' },
	currentMultiply: { kind: 'current_multiply', claimableRewardsUsd: 10.4 },
} as unknown as OpenPosition
const book = (...usd: number[]) => ({ rewardsToClaim: usd.map((valueUSD) => ({ valueUSD })) }) as unknown as LendingSnapshot

describe('claimableNow', () => {
	it('adds LP, vault and lending rewards', () => {
		const c = claimableNow(1.5, [multiply], [book(30, 7.9), null, book()])
		expect(c.lp).toBe(1.5)
		expect(c.vault).toBeCloseTo(10.4)
		expect(c.lending).toBeCloseTo(37.9)
		expect(c.total).toBeCloseTo(49.8)
	})

	it('treats unknown amounts as zero', () => {
		expect(claimableNow(null, [], [undefined, book(Number.NaN)]).total).toBe(0)
	})
})
