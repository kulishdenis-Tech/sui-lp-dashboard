import { describe, expect, it } from 'vitest'
import type { EarningsSample } from '@/services/server/earningsLog'
import { buildDailyRows, mergeDailyRows, sumDailyRows } from '@/services/server/earningsDaily'

const H = 3_600_000
// 2026-12-01 12:00 UTC = 14:00 Kyiv
const t0 = Date.UTC(2026, 11, 1, 12)

function s(ts: number, earned: number): EarningsSample {
	return {
		ts, net: 1000, walletUSD: 0, lpUSD: 1000, lendingNetUSD: 0, lending: [], vaults: [],
		positions: [{ id: 'a', protocol: 'cetus', pair: 'X', band: 'in', earned, uF: 0, uR: 0, claimed: 0, valueUSD: 1000, priceMin: 1, priceMax: 2, priceCur: 1.5 }],
	}
}

describe('earningsDaily', () => {
	it('computes per-day income from cumulative earned across days', () => {
		const rows = buildDailyRows([s(t0, 10), s(t0 + 6 * H, 12), s(t0 + 24 * H, 17), s(t0 + 30 * H, 19)])
		expect(rows.map((r) => [r.day, r.total])).toEqual([
			['2026-12-01', 3.11],
			['2026-12-02', 5.89],
		])
	})
	it('recovers income earned while the server was off and spreads it over the missed days', () => {
		// last sample 14:00 Kyiv Dec 1, then nothing until 14:00 Kyiv Dec 4: 72h, +72 earned
		const rows = buildDailyRows([s(t0 - H, 9), s(t0, 10), s(t0 + 72 * H, 82), s(t0 + 73 * H, 83)])
		expect(rows.map((r) => r.day)).toEqual(['2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04'])
		expect(rows.map((r) => r.total)).toEqual([11, 24, 24, 15])
		expect(rows.reduce((a, r) => a + r.total, 0)).toBe(74)
	})
	it('a claim is counted once even when the history lags the unclaimed drop', () => {
		// 10 accrued, claim: unclaimed → 0 before history shows it (earned dips), then history catches up
		const rows = buildDailyRows([s(t0, 0), s(t0 + H, 10), s(t0 + 2 * H, 0.5), s(t0 + 3 * H, 10.8), s(t0 + 4 * H, 11.5)])
		expect(rows[0]!.total).toBe(11.5)
	})
	it('merge keeps old stored days and lets fresh rows win', () => {
		const old = { day: '2026-11-01', total: 5, lpFees: 5, lpRewards: 0, vault: 0, lending: 0, capital: 100 }
		const a = { day: '2026-12-01', total: 1, lpFees: 1, lpRewards: 0, vault: 0, lending: 0, capital: 100 }
		const b = { ...a, total: 2, lpFees: 2 }
		expect(mergeDailyRows([old, a], [b]).map((r) => [r.day, r.total])).toEqual([['2026-11-01', 5], ['2026-12-01', 2]])
	})
	it('sums wallets per day', () => {
		const r = { day: '2026-12-01', total: 1, lpFees: 1, lpRewards: 0, vault: 0, lending: 0, capital: 100 }
		expect(sumDailyRows([[r], [r]])[0]!.total).toBe(2)
		expect(sumDailyRows([[r], [r]])[0]!.capital).toBe(200)
	})
})
