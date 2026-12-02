import { describe, expect, it } from 'vitest'
import { compactUsdTicks } from '@/utils/formatting'

describe('compactUsdTicks', () => {
	it('uses K and drops zeros', () => {
		expect(compactUsdTicks([110_000, 112_000, 115_000])).toEqual(['$110K', '$112K', '$115K'])
	})
	it('adds decimals only when needed', () => {
		expect(compactUsdTicks([112_000, 112_500, 113_000])).toEqual(['$112K', '$112.5K', '$113K'])
	})
	it('M for millions, plain below 1K', () => {
		expect(compactUsdTicks([1_000_000, 1_500_000])).toEqual(['$1M', '$1.5M'])
		expect(compactUsdTicks([0, 12.5, 25])).toEqual(['$0', '$12.5', '$25'])
	})
})
