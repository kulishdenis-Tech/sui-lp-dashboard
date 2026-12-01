import { describe, expect, it } from 'vitest'
import { buildWidgetPayload } from '@/services/server/widgetPayload'
import type { EarningsSample } from '@/services/server/earningsLog'

const H = 3_600_000
const now = 1_800_000_000_000

function sample(ts: number, net: number, extra: Partial<EarningsSample> = {}): EarningsSample {
	return { ts, net, walletUSD: 10, lpUSD: 20, lendingNetUSD: 30, positions: [], ...extra }
}

describe('buildWidgetPayload', () => {
	it('returns null without samples', () => {
		expect(buildWidgetPayload([], now)).toBeNull()
	})

	it('computes 24h change, lowest HF and LP out-of-range counts', () => {
		const list = [
			sample(now - 24 * H, 100_000),
			sample(now - 10 * H, 101_000),
			sample(now - 60_000, 106_000, {
				lending: [
					{ id: 'navi', label: 'Navi', netUSD: 1, supplied: 10, borrowed: 5, hf: 1.52, cumulative: null, dailyEst: null, apr: null },
					{ id: 'suilend', label: 'Suilend', netUSD: 1, supplied: 10, borrowed: 6, hf: 1.31, cumulative: null, dailyEst: null, apr: null },
					{ id: 'scallop', label: 'Scallop', netUSD: 1, supplied: 10, borrowed: 0, hf: 9, cumulative: null, dailyEst: null, apr: null },
				],
				positions: [
					{ id: 'a', protocol: 'bluefin', pair: 'SUI/USDC', band: 'in', earned: 1, valueUSD: 1, priceMin: 1, priceMax: 2, priceCur: 1.5 },
					{ id: 'b', protocol: 'cetus', pair: 'SUI/USDC', band: 'below', earned: 1, valueUSD: 1, priceMin: 1, priceMax: 2, priceCur: 0.5 },
					{ id: 'c', protocol: 'cetus', pair: 'DEEP/SUI', band: 'near', earned: 1, valueUSD: 1, priceMin: 1, priceMax: 2, priceCur: 1.99 },
				],
			}),
		]
		const p = buildWidgetPayload(list, now)!
		expect(p.net).toBe(106_000)
		expect(p.delta24).toEqual({ abs: 6000, pct: 6 })
		expect(p.minHf).toEqual({ label: 'Suilend', hf: 1.31 })
		expect(p.lp).toEqual({ total: 3, out: 1, near: 1 })
		expect(p.updatedAt).toBe(now - 60_000)
	})

	it('delta24 is null with no reference near 24h ago', () => {
		const p = buildWidgetPayload([sample(now - 5 * H, 100), sample(now - 60_000, 110)], now)!
		expect(p.delta24).toBeNull()
	})
})
