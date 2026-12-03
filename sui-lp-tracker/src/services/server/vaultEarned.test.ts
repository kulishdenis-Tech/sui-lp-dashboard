import { describe, expect, it } from 'vitest'
import type { EarningsSample, VaultSample } from '@/services/server/earningsLog'
import { vaultEarned } from '@/services/server/earningsReport'

const smp = (ts: number, v: VaultSample): EarningsSample => ({
	ts, net: 0, walletUSD: 0, lpUSD: 0, lendingNetUSD: 0, positions: [], lending: [], vaults: [v],
})
const vault = (coll: number, debt: number, pending: number, claimed = 0): VaultSample => ({
	id: 'm', label: 'Current Multiply USDC/USDT', valueUSD: 1000, pending, claimed, coll: [coll, 1], debt: [debt, 1],
})

describe('vaultEarned (Multiply)', () => {
	it('interest on collateral − interest on debt + rewards', () => {
		expect(vaultEarned(smp(0, vault(40000, 30000, 1)), smp(1, vault(40002, 30001.5, 1.3)))).toBeCloseTo(0.8)
	})
	it('can be negative when borrowing costs more than the collateral earns', () => {
		expect(vaultEarned(smp(0, vault(40000, 30000, 1)), smp(1, vault(40001, 30002, 1)))).toBeCloseTo(-1)
	})
	it('a rebalance (big balance move) counts rewards only', () => {
		expect(vaultEarned(smp(0, vault(40000, 30000, 1)), smp(1, vault(30000, 20000, 1.2)))).toBeCloseTo(0.2)
	})
	it('a reward claim is not income', () => {
		expect(vaultEarned(smp(0, vault(40000, 30000, 5, 0)), smp(1, vault(40000, 30000, 0.1, 5)))).toBeCloseTo(0.1)
	})
})

describe('vaultEarned rewards in coins', () => {
	it('price move on unclaimed rewards is not income; claim cancels', () => {
		const v = (amt: number, px: number, claimed: number): VaultSample => ({
			id: 'm', label: 'M', valueUSD: 1, pending: amt * px, claimed, coll: [100, 1], debt: [50, 1], rwTok: amt ? { R: [amt, px] } : {},
		})
		expect(vaultEarned(smp(0, v(10, 2, 0)), smp(1, v(10.5, 1, 0)))).toBeCloseTo(0.5)
		expect(vaultEarned(smp(0, v(10.5, 1, 0)), smp(1, v(0, 1, 10.5)))).toBeCloseTo(0)
	})
})
