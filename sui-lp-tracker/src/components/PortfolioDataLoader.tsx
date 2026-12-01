import { useEffect, useRef } from 'react'
import { useWalletAuth } from '@/hooks/useWalletAuth'
import { hydratePortfolioFromCache, useAppStore } from '@/store/appStore'

const AUTO_REFRESH_MS = 5 * 60 * 1000 // 5 min — aligns with spot-price mem-cache TTL
/** Returning to the tab/app after this long triggers an immediate refresh. */
const RESUME_REFRESH_MS = 30 * 1000

/** Loads balances + positions + lending after wallet connection, then auto-refreshes every 5 min. */
export function PortfolioDataLoader() {
	const { address, isConnected } = useWalletAuth()
	const intervalRef = useRef<ReturnType<typeof setInterval> | null>(null)

	useEffect(() => {
		if (!isConnected || !address) {
			if (intervalRef.current != null) {
				clearInterval(intervalRef.current)
				intervalRef.current = null
			}
			return
		}

		// Initial load
		let cancelled = false
		let lastLoadAt = Date.now()
		const load = () => {
			lastLoadAt = Date.now()
			void useAppStore.getState().loadAll(address)
		}
		// Paint the last saved state first (instant), then revalidate in the background.
		void hydratePortfolioFromCache(address)
			.catch(() => false)
			.then(() => {
				if (!cancelled) load()
			})

		// Back from the home screen / another tab: refresh right away if data is old.
		const onVisible = () => {
			if (document.visibilityState !== 'visible') return
			if (Date.now() - lastLoadAt >= RESUME_REFRESH_MS) load()
		}
		document.addEventListener('visibilitychange', onVisible)
		window.addEventListener('pageshow', onVisible)

		// Auto-refresh every 5 min (no forced price refresh — let the 5-min cache expire naturally)
		intervalRef.current = setInterval(load, AUTO_REFRESH_MS)

		return () => {
			cancelled = true
			document.removeEventListener('visibilitychange', onVisible)
			window.removeEventListener('pageshow', onVisible)
			if (intervalRef.current != null) {
				clearInterval(intervalRef.current)
				intervalRef.current = null
			}
		}
	}, [address, isConnected])

	return null
}
