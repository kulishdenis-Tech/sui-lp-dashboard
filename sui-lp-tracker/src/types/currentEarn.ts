import type { CurrentMultiplyRewardRow } from '@/types/currentMultiply'

/**
 * Deposit in a Current Earn vault (https://app.current.finance/earn): one coin, no debt.
 * On-chain it is a lending obligation in a market of its own, so amounts are read like a supply.
 */
export interface CurrentEarnPosition {
	kind: 'current_earn'
	vaultId: string
	/** Vault name as the Current app shows it. */
	name: string
	obligationId: string
	marketType: string
	coinType: string
	symbol: string
	/** Deposit with the interest accrued so far, in coins. */
	amount: number
	priceUsd: number | null
	/** Interest APR in percent. */
	baseAprPct: number | null
	/** Incentive APR in percent; null when it was not read (not zero). */
	rewardAprPct: number | null
	rewardAprParts: Array<{ symbol: string; aprPct: number }>
	/** Deposited minus withdrawn since the position was opened, in coins. Null: history not verified. */
	netDeposited: number | null
	/** `amount` − `netDeposited`. */
	earnedAmount: number | null
	earnedUsd: number | null
	/** Null when rewards could not be read. */
	claimableRewards: CurrentMultiplyRewardRow[] | null
	claimableRewardsUsd: number | null
	/** Rewards already paid to the wallet, USD at the claim. */
	claimedRewardsUsd: number | null
	openedAtMs: number | null
	/** Whole vault: deposits and the part that can be withdrawn right now. */
	vaultTvlUsd: number | null
	vaultAvailableUsd: number | null
	/** Notice period the vault states for large withdrawals, days. */
	withdrawalDays: number | null
	appUrl: string
}
