import { describe, expect, it } from 'vitest'
import { formatHoldingUsd, formatUSD } from './formatting'

describe('formatHoldingUsd', () => {
	it('says unpriced when a balance has no spot price', () => {
		expect(formatHoldingUsd({ humanBalance: 12, priceUSD: null, valueUSD: 0 })).toBe('unpriced')
	})

	it('keeps a real zero balance as dollars', () => {
		expect(formatHoldingUsd({ humanBalance: 0, priceUSD: null, valueUSD: 0 })).toBe('$0.00')
		expect(formatHoldingUsd({ humanBalance: 2, priceUSD: 1.5, valueUSD: 3 })).toBe('$3.00')
	})

	it('formatUSD keeps small unit prices when more digits are asked for', () => {
		expect(formatUSD(0.004)).toBe('<$0.01')
		expect(formatUSD(-0.004)).toBe('>-$0.01')
		expect(formatUSD(0.003, 6)).toBe('$0.003000')
		expect(formatUSD(0.0000001, 6)).toBe('<$0.000001')
	})
})
