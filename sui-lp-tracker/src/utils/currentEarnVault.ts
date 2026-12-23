import type { OpenPosition } from '@/types'

/** Deposit in a Current Earn vault: one coin, interest and rewards, no debt and no price range. */
export function isCurrentEarnVaultPosition(p: Pick<OpenPosition, 'currentEarn'> | null | undefined): boolean {
	return p?.currentEarn?.kind === 'current_earn'
}

/** Brand icon of a position: vault rows are stored under `cetus`, also those of Current. */
export function positionIconKey(p: Pick<OpenPosition, 'protocol' | 'cetusVault'>): string {
	return p.cetusVault?.provider === 'Current' ? 'current' : p.protocol
}

/** Vault APR in percent: interest plus incentives. Null when neither is known. */
export function vaultAprPct(p: Pick<OpenPosition, 'cetusVault' | 'currentMultiply'>): number | null {
	if (p.currentMultiply?.kind === 'current_multiply') {
		const apr = p.currentMultiply.apr
		if (apr?.coverage === 'complete' && apr.netAprPct != null) return apr.netAprPct
		if (apr?.coverage === 'partial' && apr.partialAprPct != null) return apr.partialAprPct
		return null
	}
	const parts = [p.cetusVault?.vaultAprPct, p.cetusVault?.rewardAprPct].filter(
		(x): x is number => typeof x === 'number' && Number.isFinite(x) && x >= 0 && x <= 500,
	)
	return parts.length ? parts.reduce((a, b) => a + b, 0) : null
}
