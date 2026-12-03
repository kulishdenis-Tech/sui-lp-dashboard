import type { ChartView } from '@/components/earnings/useChartView'

/** Two chart titles that double as a switch: the active one is bright, the other is muted. */
export function ChartViewTabs({
	view,
	onChange,
	firstLabel = 'Net worth',
	variant = 'tabs',
	className,
}: {
	view: ChartView
	onChange: (v: ChartView) => void
	firstLabel?: string
	/** 'caps': small uppercase labels that replace a heading; 'tabs': underlined tabs. */
	variant?: 'tabs' | 'caps'
	className?: string
}) {
	const tabs: { id: ChartView; label: string }[] = [
		{ id: 'networth', label: firstLabel },
		{ id: 'earnings', label: 'Daily earnings' },
	]
	return (
		<div role="tablist" aria-label="Chart" className={['flex items-baseline gap-4', className].filter(Boolean).join(' ')}>
			{tabs.map((t) => {
				const on = view === t.id
				const look =
					variant === 'caps'
						? [
								'text-[11px] font-medium uppercase tracking-wider',
								on ? 'text-slate-200' : 'text-slate-600 hover:text-slate-400',
							]
						: [
								'-mb-px border-b-2 pb-1 text-sm font-semibold',
								on ? 'border-sky-400 text-slate-100' : 'border-transparent text-slate-500 hover:text-slate-300',
							]
				return (
					<button
						key={t.id}
						type="button"
						role="tab"
						aria-selected={on}
						onClick={() => onChange(t.id)}
						className={[
							...look,
							'transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500/45',
						].join(' ')}
					>
						{t.label}
					</button>
				)
			})}
		</div>
	)
}
