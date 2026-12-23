/**
 * usePortfolioHistory — read-only history consumption for Overview.
 * Snapshot persistence lives in `usePortfolioSnapshotWriter` (single AppLayout mount).
 *
 * Stale-while-revalidate: the saved series is painted first and stays until a new load succeeds.
 * One series per wallet; a range is a filter over it, so switching ranges needs no request.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useCurrentAccount } from '@mysten/dapp-kit-react'
import { useAppStore } from '@/store/appStore'
import { getEffectiveWalletAddress } from '@/utils/walletAddress'
import {
	getSnapshots,
	type PortfolioHistoryRange,
	type PortfolioSnapshot,
} from '@/services/portfolioSnapshotIdb'
import { mergeSnapshotsByBucket, sanitizePortfolioSnapshots } from '@/utils/portfolioSnapshotSanitize'
import { loadSnapshotHistory, peekSnapshotHistory } from '@/services/snapshotHistoryClient'
import { subscribePortfolioHistoryChanged } from '@/hooks/portfolioHistoryEvents'

export type TimeRange = PortfolioHistoryRange

/** Re-export live parts builder for Overview history UI (no write side-effects). */
export {
	livePortfolioParts,
	type LivePortfolioParts,
} from '@/utils/portfolioSnapshotBuild'

const RANGE_MS: Record<TimeRange, number> = {
	'24h': 24 * 60 * 60 * 1000,
	'7d': 7 * 24 * 60 * 60 * 1000,
	'30d': 30 * 24 * 60 * 60 * 1000,
	all: 0,
}

const INTERVAL_MS = 15 * 60 * 1000
const REFRESH_MS = 5 * 60 * 1000
const EMPTY: PortfolioSnapshot[] = []

export type PortfolioHistoryResult = {
	snapshots: PortfolioSnapshot[]
	allSnapshots: PortfolioSnapshot[]
	isLoading: boolean
	/** True after the first successful load for the current address (avoids skeleton on poll). */
	hasLoadedOnce: boolean
	loadError: string | null
	range: TimeRange
	setRange: (r: TimeRange) => void
	/** Re-run history load for the current address + range (Retry). */
	reload: () => void
}

function filterByRange(all: PortfolioSnapshot[], range: TimeRange, now = Date.now()): PortfolioSnapshot[] {
	if (range === 'all') return all
	const fromMs = now - RANGE_MS[range]
	return all.filter((s) => s.ts >= fromMs && s.ts <= now + INTERVAL_MS)
}

export function usePortfolioHistory(): PortfolioHistoryResult {
	const manualViewAddress = useAppStore((s) => s.manualViewAddress)
	const account = useCurrentAccount()
	const walletAddr = getEffectiveWalletAddress(manualViewAddress, account?.address ?? null)

	const [range, setRange] = useState<TimeRange>('24h')
	/** The series belongs to `addr`: after a wallet switch the old one must not be shown. */
	const [series, setSeries] = useState<{ addr: string; rows: PortfolioSnapshot[] } | null>(() => {
		const rows = walletAddr ? peekSnapshotHistory(walletAddr) : null
		return rows && walletAddr ? { addr: walletAddr, rows } : null
	})
	const [isLoading, setIsLoading] = useState(true)
	const [loadError, setLoadError] = useState<string | null>(null)

	const loadGenRef = useRef(0)
	const walletAddrRef = useRef<string | null>(walletAddr)
	walletAddrRef.current = walletAddr

	const loadHistory = useCallback(async (addr: string) => {
		const myGen = ++loadGenRef.current
		const isStale = () => myGen !== loadGenRef.current || walletAddrRef.current !== addr
		setIsLoading(true)
		setLoadError(null)
		try {
			// Points this browser saved itself (a wallet the server does not monitor, or the server was away).
			const local = getSnapshots(addr)
				.catch(() => [] as PortfolioSnapshot[])
				.then((raw) => sanitizePortfolioSnapshots(raw))
			const show = async (server: PortfolioSnapshot[]) => {
				const mine = await local
				if (isStale()) return
				const rows = mine.length > 0 ? sanitizePortfolioSnapshots(mergeSnapshotsByBucket(server, mine)) : server
				setSeries({ addr, rows })
			}
			const server = await loadSnapshotHistory(addr, (saved) => void show(saved))
			if (isStale()) return
			await show(server ?? [])
		} catch (e) {
			if (!isStale()) setLoadError(e instanceof Error ? e.message : 'History load failed')
		} finally {
			if (!isStale()) setIsLoading(false)
		}
	}, [])

	useEffect(() => {
		if (!walletAddr) {
			loadGenRef.current += 1
			setSeries(null)
			setIsLoading(false)
			setLoadError(null)
			return
		}
		void loadHistory(walletAddr)
	}, [walletAddr, loadHistory])

	// New points: this browser saved one, the tab is visible again, or a few minutes passed.
	useEffect(() => {
		if (!walletAddr) return
		const refresh = () => {
			if (document.visibilityState === 'visible') void loadHistory(walletAddr)
		}
		const unsubscribe = subscribePortfolioHistoryChanged((addr) => {
			if (addr === walletAddrRef.current) void loadHistory(addr)
		})
		document.addEventListener('visibilitychange', refresh)
		window.addEventListener('pageshow', refresh)
		const timer = window.setInterval(refresh, REFRESH_MS)
		return () => {
			unsubscribe()
			document.removeEventListener('visibilitychange', refresh)
			window.removeEventListener('pageshow', refresh)
			window.clearInterval(timer)
		}
	}, [walletAddr, loadHistory])

	const reload = useCallback(() => {
		if (walletAddrRef.current) void loadHistory(walletAddrRef.current)
	}, [loadHistory])

	const allSnapshots = useMemo(
		() => (series && series.addr === walletAddr ? series.rows : EMPTY),
		[series, walletAddr],
	)
	const snapshots = useMemo(() => filterByRange(allSnapshots, range), [allSnapshots, range])

	const hasLoadedOnce = series != null && series.addr === walletAddr
	return {
		snapshots,
		allSnapshots,
		// A background refresh keeps the series on screen, so it is not "loading".
		isLoading: isLoading && !hasLoadedOnce,
		hasLoadedOnce,
		loadError,
		range,
		setRange,
		reload,
	}
}
