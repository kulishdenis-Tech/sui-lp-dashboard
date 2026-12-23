/**
 * Everything the wallet can claim now, by where it was earned. LP fees and rewards alone read as "$0" while
 * a vault and lending rewards were waiting; the phone widget already counts all three.
 */
import { isCetusVaultPosition } from '@/utils/cetusVault'
import type { LendingSnapshot, OpenPosition } from '@/types'

export type Claimable = { lp: number; vault: number; lending: number; total: number }

const n = (v: number | null | undefined) => (typeof v === 'number' && Number.isFinite(v) ? Math.max(0, v) : 0)

export function vaultClaimableUsd(p: OpenPosition): number {
	if (p.currentMultiply?.kind === 'current_multiply') return n(p.currentMultiply.claimableRewardsUsd)
	return (p.cetusVault?.pendingStakeRewards ?? []).reduce((s, r) => s + n(r.amountUSD), 0)
}

export function claimableNow(
	/** Unclaimed LP fees + rewards (vaults excluded), as shown on the LP screens. */
	lpUnclaimedUsd: number | null,
	positions: readonly OpenPosition[],
	lending: ReadonlyArray<LendingSnapshot | null | undefined>,
): Claimable {
	const lp = n(lpUnclaimedUsd)
	const vault = positions.filter(isCetusVaultPosition).reduce((s, p) => s + vaultClaimableUsd(p), 0)
	const lend = lending.reduce((s, b) => s + (b?.rewardsToClaim ?? []).reduce((a, r) => a + n(r.valueUSD), 0), 0)
	return { lp, vault, lending: lend, total: lp + vault + lend }
}
