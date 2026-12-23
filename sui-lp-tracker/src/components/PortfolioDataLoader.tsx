import { useEffect, useRef } from 'react'
import { useWalletAuth } from '@/hooks/useWalletAuth'
import { hydratePortfolioFromCache, useAppStore } from '@/store/appStore'

/** The server state is one small request: poll it at about the worker's pace. */
const SERVER_POLL_MS = 2 * 60 * 1000
/** Without it (server worker away, wallet not monitored) every refresh is a full chain scan. */
const LIVE_REFRESH_MS = 5 * 60 * 1000
/** Returning to the tab/app after this long triggers an immediate refresh. */
const RESUME_REFRESH_MS = 30 * 1000

/** Loads balances + positions + lending after wallet connection, then keeps them fresh. */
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

		intervalRef.current = setInterval(() => {
			if (document.visibilityState !== 'visible') return
			const live = useAppStore.getState().portfolioSource === 'live'
			if (live && Date.now() - lastLoadAt < LIVE_REFRESH_MS) return
			load()
		}, SERVER_POLL_MS)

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
