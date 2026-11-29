/** Empty lending snapshots without importing protocol SDKs (keeps appStore graph thin). */
import type { LendingRewardToClaim, LendingSnapshot } from '@/types'

const emptyRewards = [] as LendingRewardToClaim[]

export const EMPTY_SUILEND_SNAP: LendingSnapshot = {
	supplies: [],
	borrows: [],
	totalSuppliedUSD: 0,
	totalBorrowedUSD: 0,
	netValueUSD: 0,
	healthFactor: null,
	rewardsToClaim: emptyRewards,
	protocol: 'Suilend',
}

export const EMPTY_NAVI_SNAP: LendingSnapshot = {
	supplies: [],
	borrows: [],
	totalSuppliedUSD: 0,
	totalBorrowedUSD: 0,
	netValueUSD: 0,
	healthFactor: null,
	rewardsToClaim: emptyRewards,
	protocol: 'Navi',
}

export const EMPTY_SCALLOP_SNAP: LendingSnapshot = {
	supplies: [],
	borrows: [],
	totalSuppliedUSD: 0,
	totalBorrowedUSD: 0,
	netValueUSD: 0,
	healthFactor: null,
	rewardsToClaim: emptyRewards,
	protocol: 'Scallop',
}

export const EMPTY_CURRENT_SNAP: LendingSnapshot = {
	supplies: [],
	borrows: [],
	totalSuppliedUSD: 0,
	totalBorrowedUSD: 0,
	netValueUSD: 0,
	healthFactor: null,
	rewardsToClaim: emptyRewards,
	protocol: 'Current',
}
