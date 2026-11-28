import { describe, expect, it } from 'vitest'

/**
 * Unit of the missing-exit NaN rule (mirrors cetusClosedPositions build branch).
 * Full adapter needs RPC; this locks the formula the UI depends on.
 */
function closedPnlFromAmounts(opts: {
	depositedA: number
	depositedB: number
	withdrawnA: number
	withdrawnB: number
	pxA: number
	pxB: number
	hasAdd: boolean
	hasRemove: boolean
}) {
	const missingDepositBasis = !opts.hasAdd
	const closedValueUSD =
		(opts.pxA > 0 ? opts.withdrawnA * opts.pxA : 0) + (opts.pxB > 0 ? opts.withdrawnB * opts.pxB : 0)
	const hasExitLiquidity =
		opts.withdrawnA > 0 || opts.withdrawnB > 0 || opts.hasRemove
	if (missingDepositBasis) {
		return { depositedUSD: Number.NaN, closedValueUSD: Number.NaN, pnlUSD: Number.NaN, pnlPct: Number.NaN, partial: true }
	}
	const depositedUSD =
		(opts.pxA > 0 ? opts.depositedA * opts.pxA : 0) + (opts.pxB > 0 ? opts.depositedB * opts.pxB : 0)
	if (!hasExitLiquidity) {
		return {
			depositedUSD,
			closedValueUSD: Number.NaN,
			pnlUSD: Number.NaN,
			pnlPct: Number.NaN,
			partial: true,
		}
	}
	const pnlUSD = closedValueUSD - depositedUSD
	return {
		depositedUSD,
		closedValueUSD,
		pnlUSD,
		pnlPct: depositedUSD > 0 ? (pnlUSD / depositedUSD) * 100 : 0,
		partial: false,
	}
}

describe('Cetus closed missing exit value', () => {
	it('deposit without withdraw → NaN PnL/ROI (not −100%) + partial', () => {
		const r = closedPnlFromAmounts({
			depositedA: 10,
			depositedB: 0,
			withdrawnA: 0,
			withdrawnB: 0,
			pxA: 2,
			pxB: 1,
			hasAdd: true,
			hasRemove: false,
		})
		expect(r.partial).toBe(true)
		expect(Number.isFinite(r.pnlUSD)).toBe(false)
		expect(Number.isFinite(r.pnlPct)).toBe(false)
		expect(r.pnlPct).not.toBe(-100)
		expect(r.depositedUSD).toBe(20)
	})

	it('deposit + withdraw → finite PnL', () => {
		const r = closedPnlFromAmounts({
			depositedA: 10,
			depositedB: 0,
			withdrawnA: 8,
			withdrawnB: 0,
			pxA: 2,
			pxB: 1,
			hasAdd: true,
			hasRemove: true,
		})
		expect(r.partial).toBe(false)
		expect(r.pnlUSD).toBe(-4)
		expect(r.pnlPct).toBe(-20)
	})
})
