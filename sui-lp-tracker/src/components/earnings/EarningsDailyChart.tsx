import { useEffect, useMemo, useRef, useState } from 'react'
import {
	createChart,
	HistogramSeries,
	LineSeries,
	type IChartApi,
	type ISeriesApi,
	type Time,
} from 'lightweight-charts'
import { useEarningsDaily, type EarningsDailyRow } from '@/components/earnings/useEarningsDaily'

const PERIODS = [
	{ id: '7d', label: '7D', days: 7 },
	{ id: '30d', label: '30D', days: 30 },
	{ id: '90d', label: '90D', days: 90 },
	{ id: 'all', label: 'All', days: 0 },
] as const
type PeriodId = (typeof PERIODS)[number]['id']

const money = (n: number) => `$${n.toLocaleString('en-US', { maximumFractionDigits: n >= 100 ? 0 : 2 })}`

type Props = {
	walletAddr: string | null | undefined
	hideAmounts?: boolean
	height?: number
	className?: string
}

/** Bars = income per Kyiv day (LP fees + rewards + vault + lending); line = cumulative total for the period. */
export function EarningsDailyChart({ walletAddr, hideAmounts = false, height = 220, className }: Props) {
	const { rows, loading, error } = useEarningsDaily(walletAddr)
	const [period, setPeriod] = useState<PeriodId>('30d')
	const hostRef = useRef<HTMLDivElement>(null)
	const chartRef = useRef<IChartApi | null>(null)
	const barsRef = useRef<ISeriesApi<'Histogram'> | null>(null)
	const lineRef = useRef<ISeriesApi<'Line'> | null>(null)
	const [hover, setHover] = useState<EarningsDailyRow | null>(null)

	const visible = useMemo(() => {
		const days = PERIODS.find((p) => p.id === period)?.days ?? 0
		return days > 0 ? rows.slice(-days) : rows
	}, [rows, period])
	const sum = useMemo(() => visible.reduce((a, r) => a + r.total, 0), [visible])
	const avg = visible.length ? sum / visible.length : 0

	useEffect(() => {
		const el = hostRef.current
		if (!el) return
		const chart = createChart(el, {
			width: Math.max(el.clientWidth, 280),
			height,
			handleScroll: { vertTouchDrag: false },
			layout: { background: { color: 'transparent' }, textColor: '#94a3b8', attributionLogo: false },
			grid: { vertLines: { visible: false }, horzLines: { color: 'rgba(51,65,85,0.45)' } },
			rightPriceScale: { borderVisible: false, scaleMargins: { top: 0.1, bottom: 0 } },
			leftPriceScale: { visible: true, borderVisible: false, scaleMargins: { top: 0.1, bottom: 0.05 } },
			timeScale: { borderColor: '#1e293b', timeVisible: false, ticksVisible: false },
			crosshair: { vertLine: { labelVisible: false, color: 'rgba(148,163,184,0.35)', style: 3 } },
		})
		const bars = chart.addSeries(HistogramSeries, {
			color: '#34d399',
			priceScaleId: 'right',
			priceFormat: { type: 'custom', formatter: (v: number) => money(v) },
		})
		const line = chart.addSeries(LineSeries, {
			color: '#38bdf8',
			lineWidth: 2,
			priceScaleId: 'left',
			lastValueVisible: true,
			priceLineVisible: false,
			priceFormat: { type: 'custom', formatter: (v: number) => money(v) },
		})
		chartRef.current = chart
		barsRef.current = bars
		lineRef.current = line
		const ro = new ResizeObserver(() => chart.applyOptions({ width: Math.max(el.clientWidth, 280) }))
		ro.observe(el)
		return () => {
			ro.disconnect()
			chart.remove()
			chartRef.current = null
			barsRef.current = null
			lineRef.current = null
		}
	}, [height])

	useEffect(() => {
		const chart = chartRef.current
		const bars = barsRef.current
		const line = lineRef.current
		if (!chart || !bars || !line) return
		let cum = 0
		bars.setData(visible.map((r) => ({ time: r.day as Time, value: r.total })))
		line.setData(
			visible.map((r) => {
				cum += r.total
				return { time: r.day as Time, value: Math.round(cum * 100) / 100 }
			}),
		)
		chart.applyOptions({
			rightPriceScale: { visible: !hideAmounts },
			leftPriceScale: { visible: !hideAmounts },
		})
		chart.timeScale().fitContent()
		const byDay = new Map(visible.map((r) => [r.day, r]))
		const onMove = (p: { time?: Time }) => {
			setHover(typeof p.time === 'string' ? (byDay.get(p.time) ?? null) : null)
		}
		chart.subscribeCrosshairMove(onMove)
		return () => chart.unsubscribeCrosshairMove(onMove)
	}, [visible, hideAmounts])

	const show = (n: number) => (hideAmounts ? '••••' : money(n))
	const focus = hover

	return (
		<div className={className}>
			<div className="mb-2 flex flex-wrap items-center gap-x-3 gap-y-1">
				<div className="text-sm font-medium text-slate-200">Daily earnings</div>
				<div className="flex gap-1">
					{PERIODS.map((p) => (
						<button
							key={p.id}
							type="button"
							onClick={() => setPeriod(p.id)}
							className={[
								'rounded-control h-control-compact px-2.5 text-xs font-medium transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500/45',
								period === p.id ? 'bg-sky-500/25 text-sky-200' : 'text-slate-500 hover:text-slate-300',
							].join(' ')}
						>
							{p.label}
						</button>
					))}
				</div>
				<div className="ml-auto text-xs text-slate-400">
					{focus ? (
						<span>
							{focus.day}: <span className="text-emerald-300">{show(focus.total)}</span>
							{hideAmounts ? null : (
								<span className="text-slate-500">
									{' '}
									· fees {money(focus.lpFees)} · rewards {money(focus.lpRewards + focus.vault)} · lending {money(focus.lending)}
								</span>
							)}
						</span>
					) : (
						<span>
							Total <span className="text-sky-300">{show(sum)}</span> · avg/day <span className="text-slate-200">{show(avg)}</span>
						</span>
					)}
				</div>
			</div>
			<div className="relative">
				<div ref={hostRef} style={{ height }} />
				{visible.length === 0 ? (
					<div className="absolute inset-0 flex items-center justify-center text-sm text-slate-500">
						{loading ? 'Loading…' : error ? `Unavailable — ${error}` : 'No earnings data yet — it builds up daily'}
					</div>
				) : null}
			</div>
			<div className="mt-1 flex gap-3 text-[11px] text-slate-500">
				<span><span className="mr-1 inline-block h-2 w-2 rounded-sm bg-emerald-400" />per day (right axis)</span>
				<span><span className="mr-1 inline-block h-0.5 w-3 bg-sky-400 align-middle" />cumulative (left axis)</span>
			</div>
		</div>
	)
}
