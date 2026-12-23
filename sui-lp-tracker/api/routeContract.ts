/**
 * One route table for the dashboard API.
 * `serve:prod` and Vite plugins load `module`. Dedicated plugins cover
 * candles / OKX / CoinGecko. Do not also register `localApiPlugin()`.
 */
export type DevAdapter =
	| 'advisor-plugin'
	| 'analytics-plugin'
	| 'dedicated-plugin'
	| 'stub'
	| 'vite-proxy'

export type ApiRoute = {
	path: string
	/** Vercel file, as a Vite `ssrLoadModule` id. Null when dev-only. */
	module: string | null
	devAdapter: DevAdapter
	/** Loopback bot. The phone opens Vite :5180, never this port. */
	proxyTarget?: string
}

export const API_ROUTES: readonly ApiRoute[] = [
	{ path: '/api/advisor/state', module: '/api/advisor/state.ts', devAdapter: 'advisor-plugin' },
	{
		path: '/api/advisor/current-cashflow',
		module: '/api/advisor/current-cashflow.ts',
		devAdapter: 'advisor-plugin',
	},
	{ path: '/api/snapshots', module: '/api/snapshots.ts', devAdapter: 'analytics-plugin' },
	{ path: '/api/lp-history', module: '/api/lp-history.ts', devAdapter: 'analytics-plugin' },
	{ path: '/api/visits', module: '/api/visits.ts', devAdapter: 'analytics-plugin' },
	{
		path: '/api/wallet-nicknames',
		module: '/api/wallet-nicknames.ts',
		devAdapter: 'analytics-plugin',
	},
	{ path: '/api/overview', module: '/api/overview.ts', devAdapter: 'analytics-plugin' },
	{ path: '/api/portfolio-state', module: '/api/portfolio-state.ts', devAdapter: 'analytics-plugin' },
	{ path: '/api/widget', module: '/api/widget.ts', devAdapter: 'analytics-plugin' },
	{ path: '/api/earnings-daily', module: '/api/earnings-daily.ts', devAdapter: 'analytics-plugin' },
	{ path: '/api/deploy-status', module: '/api/deploy-status.ts', devAdapter: 'analytics-plugin' },
	{ path: '/api/coingecko', module: '/api/coingecko.ts', devAdapter: 'dedicated-plugin' },
	{ path: '/api/okx', module: '/api/okx.ts', devAdapter: 'dedicated-plugin' },
	{ path: '/api/pool-quote', module: '/api/pool-quote.ts', devAdapter: 'dedicated-plugin' },
	{ path: '/api/lp/pool-candles', module: null, devAdapter: 'dedicated-plugin' },
	{ path: '/api/dev/portfolio-snapshot', module: null, devAdapter: 'dedicated-plugin' },
	{ path: '/api/activity/export', module: null, devAdapter: 'dedicated-plugin' },
	{ path: '/api/ext', module: '/api/ext.ts', devAdapter: 'stub' },
	{
		path: '/api/autopilot',
		module: null,
		devAdapter: 'vite-proxy',
		proxyTarget: 'http://127.0.0.1:5191',
	},
]

export function routesFor(adapter: DevAdapter): ReadonlyArray<ApiRoute> {
	return API_ROUTES.filter((route) => route.devAdapter === adapter)
}

/** Shared Vercel module for a pathname, or null when a dedicated plugin owns it. */
export function sharedHandlerModule(pathname: string): string | null {
	const route = API_ROUTES.find((item) => item.path === pathname)
	if (!route?.module) return null
	if (route.devAdapter === 'dedicated-plugin' || route.devAdapter === 'stub') return null
	return route.module
}
