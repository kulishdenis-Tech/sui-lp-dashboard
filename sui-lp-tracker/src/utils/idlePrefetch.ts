/**
 * After the first screen is up, quietly warm the lazy route/tab chunks in idle time so
 * switching tabs is instant (and the Service Worker caches them for the next open).
 * Skipped on Save-Data / slow connections. Never throws, never blocks rendering.
 */
type Loader = () => Promise<unknown>

const desktop: Loader[] = [
	() => import('@/components/portfolioHistory/PortfolioChart'),
	() => import('@/components/balance/BalanceDashboard'),
	() => import('@/components/positions/LpModule'),
	() => import('@/components/lending/LendingModule'),
	() => import('@/pages/activity/ActivityPage'),
	() => import('@/pages/PositionDetailPage'),
]

const mobile: Loader[] = [
	() => import('@/components/portfolioHistory/PortfolioChart'),
	() => import('@/components/balance/BalanceDashboard'),
	() => import('@/components/positions/LpModule'),
	() => import('@/components/lending/LendingModule'),
	() => import('@/pages/activity/ActivityPage'),
	() => import('@/mobile/pages/PositionDetailPage'),
]

type NetInfo = { saveData?: boolean; effectiveType?: string }

export function shouldPrefetch(conn: NetInfo | undefined): boolean {
	if (!conn) return true
	if (conn.saveData) return false
	return !(conn.effectiveType === 'slow-2g' || conn.effectiveType === '2g')
}

let started = false

export function scheduleIdlePrefetch(isMobile: boolean, delayMs = 4000): void {
	if (started || typeof window === 'undefined') return
	if (!shouldPrefetch((navigator as Navigator & { connection?: NetInfo }).connection)) return
	started = true
	const queue = [...(isMobile ? mobile : desktop)]
	const idle: (cb: () => void) => void =
		'requestIdleCallback' in window
			? (cb) => (window as Window & typeof globalThis).requestIdleCallback(cb, { timeout: 5000 })
			: (cb) => void setTimeout(cb, 300)
	const next = () => {
		const load = queue.shift()
		if (!load) return
		void load()
			.catch(() => {})
			.finally(() => idle(next))
	}
	setTimeout(() => idle(next), delayMs)
}
