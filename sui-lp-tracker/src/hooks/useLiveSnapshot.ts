import { useMemo } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { useAppStore } from '@/store/appStore'
import { buildPortfolioSnapshot } from '@/utils/portfolioSnapshotBuild'
import type { PortfolioSnapshot } from '@/services/portfolioSnapshotIdb'

/** Live portfolio value from the store (null while loading or incomplete). */
export function useLiveSnapshot(walletAddr: string | null): PortfolioSnapshot | null {
	const slice = useAppStore(
		useShallow((s) => ({
			netWorth: s.netWorth,
			openPositions: s.openPositions,
			lendingSnapshot: s.lendingSnapshot,
			naviSnapshot: s.naviSnapshot,
			currentSnapshot: s.currentSnapshot,
			isLoadingBalances: s.isLoadingBalances,
			isLoadingPositions: s.isLoadingPositions,
			isLoadingLending: s.isLoadingLending,
			walletBalancesStatus: s.walletBalancesStatus,
			walletBalancesError: s.walletBalancesError,
			lendingError: s.lendingError,
			positionsError: s.positionsError,
			lastLoadError: s.lastLoadError,
		})),
	)
	return useMemo(
		() => (walletAddr ? buildPortfolioSnapshot(walletAddr, slice) : null),
		[walletAddr, slice],
	)
}
