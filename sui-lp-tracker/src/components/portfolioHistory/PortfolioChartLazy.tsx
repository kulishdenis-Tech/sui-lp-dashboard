/**
 * The history chart brings a 165 kB chart library. Numbers on the start screen do not wait for it: the chart
 * area shows a placeholder, and the library comes along (route preload on desktop, idle time on mobile).
 */
import { lazy, Suspense, type ComponentProps, type Ref } from 'react'
import type { PortfolioChart, PortfolioChartHandle } from '@/components/portfolioHistory/PortfolioChart'

const Chart = lazy(() =>
	import('@/components/portfolioHistory/PortfolioChart').then((m) => ({ default: m.PortfolioChart })),
)

export function PortfolioChartLazy({
	fallbackHeight,
	ref,
	...props
}: ComponentProps<typeof PortfolioChart> & { fallbackHeight: number; ref?: Ref<PortfolioChartHandle> }) {
	return (
		<Suspense
			fallback={<div className="animate-pulse rounded-lg bg-slate-800/35" style={{ height: fallbackHeight }} />}
		>
			<Chart ref={ref} {...props} />
		</Suspense>
	)
}
