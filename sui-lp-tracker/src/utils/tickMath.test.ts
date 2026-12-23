import { TickMath } from '@mmt-finance/clmm-sdk'
import BN from 'bn.js'
import { describe, expect, it } from 'vitest'
import { sqrtPriceX64ToPrice, tickToPrice } from './tickMath'

describe('tick math matches the SDK', () => {
	it.each([
		[-74743, 9, 6],
		[-46000, 6, 9],
		[0, 9, 9],
		[69082, 8, 6],
		[-443636, 9, 9],
		[443636, 6, 9],
	])('tick %i (%i/%i decimals)', (tick, da, db) => {
		const sdk = TickMath.tickIndexToPrice(tick, da, db).toNumber()
		expect(tickToPrice(tick, da, db) / sdk).toBeCloseTo(1, 7)
		const sqrt = TickMath.tickIndexToSqrtPriceX64(tick).toString()
		const sdkSqrt = TickMath.sqrtPriceX64ToPrice(new BN(sqrt), da, db).toNumber()
		expect(sqrtPriceX64ToPrice(sqrt, da, db) / sdkSqrt).toBeCloseTo(1, 7)
	})
})
