import { useEffect, useMemo, useRef, useState } from 'react'
import { useEarningsDaily, type EarningsDailyRow } from '@/components/earnings/useEarningsDaily'
import {
	kyivNow,
	niceTicks,
	PERIODS,
	periodRows,
	periodStats,
	weekdayShort,
	type PeriodId,
} from '@/components/earnings/earningsStats'

const usd = (n: number, digits?: number) =>
	`$${Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: digits ?? (Math.abs(n) >= 100 ? 0 : 2) })}`
const signedUsd = (n: number) => (Math.abs(n) < 0.005 ? '$0' : `${n < 0 ? '−' : '+'}${usd(n)}`)
const pct = (n: number) => {
	const d = Math.abs(n) >= 10 ? 0 : Math.abs(n) >= 1 ? 1 : 2
	return `${n < 0 ? '−' : n > 0 ? '+' : ''}${Math.abs(n).toFixed(d)}%`
}
const axisUsd = (t: number) => (Math.abs(t) >= 1000 ? `$${+(t / 1000).toFixed(1)}K` : `$${t}`)

const SLOTS = 30
const PAD = { t: 14, b: 34 }
const COL = { lp: '#34d399', vault: '#a78bfa', lending: '#38bdf8', neg: '#f87171', line: '#e6b84a' }

type Props = {
	walletAddr: string | null | undefined
	hideAmounts?: boolean
	height?: number
	className?: string
	/** Show the "Daily earnings" heading (off when a tab switch already names the chart). */
	showTitle?: boolean
}

function Tile({ label, value, sub, tone, title }: { label: string; value: string; sub?: string; tone?: 'pos' | 'neg'; title?: string }) {
	return (
		<div className="min-w-0 rounded-control bg-slate-900/60 px-2.5 py-1.5" title={title}>
			<div className="text-[10px] uppercase tracking-wide text-slate-500">{label}</div>
			<div className={['truncate text-sm font-semibold tabular-nums', tone === 'neg' ? 'text-rose-300' : tone === 'pos' ? 'text-emerald-300' : 'text-slate-100'].join(' ')}>
				{value}
			</div>
			<div className="truncate text-[10px] text-slate-500">{sub || ' '}</div>
		</div>
	)
}

/**
 * Daily income per Kyiv day: LP (fees + rewards), Vault (Multiply: interest − borrow cost + rewards),
 * Lending (deposit interest − borrow interest + rewards). Measured snapshot to snapshot.
 * Bars: that day's income (left axis, $); line: running total for the period (right axis, % of capital).
 */
export function EarningsDailyChart({ walletAddr, hideAmounts = false, height = 220, className, showTitle = true }: Props) {
	const { rows, loading, error } = useEarningsDaily(walletAddr)
	const [period, setPeriod] = useState<PeriodId>('7d')
	const [hover, setHover] = useState<number | null>(null)
	const frameRef = useRef<HTMLDivElement>(null)
	const scrollRef = useRef<HTMLDivElement>(null)
	const [frameW, setFrameW] = useState(320)

	useEffect(() => {
		const el = frameRef.current
		if (!el) return
		const ro = new ResizeObserver(() => setFrameW(Math.max(240, el.clientWidth)))
		ro.observe(el)
		setFrameW(Math.max(240, el.clientWidth))
		return () => ro.disconnect()
	}, [])

	const [tick, setTick] = useState(() => Date.now())
	useEffect(() => {
		const id = window.setInterval(() => setTick(Date.now()), 60_000)
		return () => window.clearInterval(id)
	}, [])
	const now = kyivNow(tick)
	const points = useMemo(() => (rows.length ? periodRows(rows, period, now.date) : []), [rows, period, now.date])
	const stats = useMemo(() => periodStats(points, now.date, now.dayFraction), [points, now.date, now.dayFraction])
	const yday = points.find((r) => r.day === addDay(now.date, -1))
	const today = points.find((r) => r.day === now.date)
	const base = stats.base

	const h = Math.max(150, height)
	const innerH = h - PAD.t - PAD.b
	const partsOf = (r: EarningsDailyRow) => [r.lpFees + r.lpRewards, r.vault, r.lending]
	const barMax = Math.max(0, ...points.map((r) => partsOf(r).reduce((a, v) => a + Math.max(0, v), 0)))
	const barMin = Math.min(0, ...points.map((r) => partsOf(r).reduce((a, v) => a + Math.min(0, v), 0)))
	const barTicks = niceTicks(barMin, barMax)
	const cum = useMemo(() => points.reduce<number[]>((a, r) => [...a, (a[a.length - 1] ?? 0) + r.total], []), [points])
	const cumTicks = niceTicks(Math.min(0, ...cum), Math.max(0, ...cum))
	const padL = 46
	const padR = 50
	const n = points.length || 1
	const avail = Math.max(120, frameW - padL - padR - 6)
	const slotW = n > SLOTS ? avail / SLOTS : avail / n
	const bw = Math.max(5, Math.min(30, slotW * 0.55))
	const plotW = n * slotW
	const lo = barTicks[0]!
	const hi = barTicks[barTicks.length - 1]!
	const yBar = (v: number) => PAD.t + innerH - ((v - lo) / (hi - lo || 1)) * innerH
	const cLo = cumTicks[0]!
	const cHi = cumTicks[cumTicks.length - 1]!
	const yCum = (v: number) => PAD.t + innerH - ((v - cLo) / (cHi - cLo || 1)) * innerH
	const zero = yBar(0)
	const wide = n > SLOTS

	useEffect(() => {
		const s = scrollRef.current
		if (s) s.scrollLeft = wide ? s.scrollWidth : 0
	}, [wide, n, period])

	const dateEvery = n <= 14 ? 1 : Math.max(Math.ceil(34 / slotW), n <= 31 ? 2 : 7)
	const wdEvery = slotW >= 18 ? 1 : dateEvery
	const fs = n > 14 ? 9 : 11
	const mask = (s: string) => (hideAmounts ? '••••' : s)
	const rightFmt = (t: number) => (base > 0 ? pct((t / base) * 100) : axisUsd(t))

	const focus: EarningsDailyRow | null = hover != null ? (points[hover] ?? null) : null
	const periodLabel = PERIODS.find((p) => p.id === period)?.title ?? ''

	return (
		<div className={className}>
			<div className="mb-2 flex flex-wrap items-center gap-x-3 gap-y-1">
				{showTitle ? <div className="text-sm font-medium text-slate-200">Daily earnings</div> : null}
				<div className="flex flex-wrap gap-1">
					{PERIODS.map((p) => (
						<button
							key={p.id}
							type="button"
							title={p.title}
							onClick={() => setPeriod(p.id)}
							className={[
								'rounded-control h-control-compact px-2 text-xs font-medium transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500/45',
								period === p.id ? 'bg-sky-500/25 text-sky-200' : 'text-slate-500 hover:text-slate-300',
							].join(' ')}
						>
							{p.label}
						</button>
					))}
				</div>
			</div>

			<div className="mb-2 grid grid-cols-3 gap-1.5 sm:grid-cols-6">
				<Tile
					label="Today"
					value={mask(signedUsd(today?.total ?? 0))}
					sub={base > 0 ? mask(pct(((today?.total ?? 0) / base) * 100)) : 'since 00:00 Kyiv'}
					title="Since 00:00 Kyiv time: LP (fees + rewards) + Vault + Lending (interest earned − interest paid + rewards)."
					tone={(today?.total ?? 0) > 0 ? 'pos' : undefined}
				/>
				<Tile label="Yesterday" value={mask(signedUsd(yday?.total ?? 0))} sub={base > 0 ? mask(pct(((yday?.total ?? 0) / base) * 100)) : ''} />
				<Tile
					label="Per day"
					value={mask(signedUsd(stats.avgDay))}
					sub={base > 0 ? mask(`${pct((stats.avgDay / base) * 100)} of capital`) : ''}
					title="Per day of the period; today counts only for the hours that have passed."
				/>
				<Tile
					label="Total"
					value={mask(signedUsd(stats.sum))}
					sub={base > 0 ? mask(pct((stats.sum / base) * 100)) : `${stats.n} d`}
					title={`${periodLabel}. % is measured against average net worth over the period.`}
					tone={stats.sum > 0 ? 'pos' : stats.sum < 0 ? 'neg' : undefined}
				/>
				<Tile
					label="Best day"
					value={stats.best ? mask(signedUsd(stats.best.total)) : '--'}
					sub={stats.best ? `${weekdayShort(stats.best.day)} ${stats.best.day.slice(5)}` : ''}
				/>
				<Tile
					label="Worst day"
					value={stats.worst ? mask(signedUsd(stats.worst.total)) : '--'}
					sub={stats.worst ? `${weekdayShort(stats.worst.day)} ${stats.worst.day.slice(5)}` : ''}
					title="Today is left out until it is over."
				/>
			</div>

			<div className="relative">
				<div ref={frameRef} className="relative w-full" style={{ height: h }}>
					{points.length > 0 ? (
						<>
							<svg width={padL} height={h} className="absolute left-0 top-0" aria-hidden="true">
								{barTicks.map((t) => (
									<text key={t} x={padL - 6} y={yBar(t) + 3} fill="#94a3b8" fontSize="10" textAnchor="end">
										{hideAmounts ? '' : axisUsd(t)}
									</text>
								))}
							</svg>
							<div ref={scrollRef} className="absolute top-0 overflow-x-auto overflow-y-hidden" style={{ left: padL, width: Math.max(0, frameW - padL - padR), height: h }}>
								<svg width={Math.max(plotW + 6, frameW - padL - padR)} height={h} onMouseLeave={() => setHover(null)}>
									{barTicks.map((t) => (
										<line key={t} x1={0} x2={plotW + 6} y1={yBar(t)} y2={yBar(t)} stroke="rgba(51,65,85,0.45)" strokeDasharray={t === 0 ? undefined : '2 3'} />
									))}
									{points.map((r, i) => {
										const x = i * slotW + (slotW - bw) / 2
										const parts = [
											{ v: r.lpFees + r.lpRewards, c: COL.lp },
											{ v: r.vault, c: COL.vault },
											{ v: r.lending, c: COL.lending },
										]
										// Income stacks up from zero, losses (e.g. net borrow interest) stack down, each in its own colour.
										let up = 0
										let down = 0
										const empty = parts.every((p) => !p.v)
										return (
											<g key={r.day} opacity={hover == null || hover === i ? 1 : 0.55}>
												{empty ? (
													<rect x={x} y={zero - 1} width={bw} height={1} fill="#475569" />
												) : (
													parts.map((p, k) => {
														if (!p.v) return null
														const from = p.v > 0 ? up : down
														const to = from + p.v
														if (p.v > 0) up = to
														else down = to
														const y1 = yBar(Math.max(from, to))
														const y2 = yBar(Math.min(from, to))
														return (
															<rect
																key={k}
																x={x}
																y={y1}
																width={bw}
																height={Math.max(1, y2 - y1)}
																fill={p.v < 0 ? COL.neg : p.c}
																fillOpacity={p.v < 0 ? 0.85 : 1}
																rx={1.5}
															/>
														)
													})
												)}
											</g>
										)
									})}
									{!hideAmounts && points.length > 1 ? (
										<>
											<polyline
												fill="none"
												stroke={COL.line}
												strokeWidth={1.8}
												points={cum.map((c, i) => `${i * slotW + slotW / 2},${yCum(c)}`).join(' ')}
											/>
											<line x1={0} x2={plotW} y1={yBar(stats.avgDay)} y2={yBar(stats.avgDay)} stroke="#f1f5f9" strokeOpacity={0.55} strokeDasharray="4 3" />
										</>
									) : null}
									{points.map((r, i) => {
										const x = i * slotW + slotW / 2
										const fromEnd = n - 1 - i
										const wd = weekdayShort(r.day)
										const fill = wd === 'Sa' || wd === 'Su' ? '#a08a64' : '#64748b'
										return (
											<g key={`l${r.day}`}>
												{fromEnd % wdEvery === 0 ? (
													<text x={x} y={h - 20} fill={fill} fontSize={fs} textAnchor="middle">{wd}</text>
												) : null}
												{fromEnd % dateEvery === 0 ? (
													<text x={x} y={h - 7} fill={fill} fontSize={fs} textAnchor="middle">{r.day.slice(5)}</text>
												) : null}
												<rect x={i * slotW} y={PAD.t} width={slotW} height={innerH} fill="transparent" onMouseEnter={() => setHover(i)} onClick={() => setHover(i)} />
											</g>
										)
									})}
								</svg>
							</div>
							<svg width={padR} height={h} className="absolute right-0 top-0" aria-hidden="true">
								{hideAmounts
									? null
									: cumTicks.map((t) => (
											<text key={t} x={padR - 4} y={yCum(t) + 3} fill={COL.line} fontSize="10" textAnchor="end">
												{rightFmt(t)}
											</text>
										))}
							</svg>
						</>
					) : (
						<div className="flex h-full items-center justify-center text-sm text-slate-500">
							{loading ? 'Loading…' : error ? `Unavailable — ${error}` : 'No earnings data yet — it builds up daily'}
						</div>
					)}
				</div>
			</div>

			<div className="mt-1 min-h-4 text-[11px] text-slate-400">
				{focus ? (
					<span>
						{weekdayShort(focus.day)} {focus.day.slice(5)}: <span className="text-emerald-300">{mask(signedUsd(focus.total))}</span>
						{hideAmounts ? null : (
							<span className="text-slate-500">
								{' '}
								· LP {signedUsd(focus.lpFees + focus.lpRewards)} (fees {usd(focus.lpFees)}, rewards {usd(focus.lpRewards)}) · vault {signedUsd(focus.vault)} · lending {signedUsd(focus.lending)}
								{base > 0 ? ` · ${pct((focus.total / base) * 100)} of capital` : ''}
							</span>
						)}
					</span>
				) : (
					<span className="flex flex-wrap gap-x-3 text-slate-500">
						<span><span className="mr-1 inline-block h-2 w-2 rounded-sm" style={{ background: COL.lp }} />LP</span>
						<span><span className="mr-1 inline-block h-2 w-2 rounded-sm" style={{ background: COL.vault }} />Vault</span>
						<span><span className="mr-1 inline-block h-2 w-2 rounded-sm" style={{ background: COL.lending }} />Lending</span>
						{barMin < 0 ? (
							<span title="Lending or Vault paid more interest on debt than they earned that day">
								<span className="mr-1 inline-block h-2 w-2 rounded-sm" style={{ background: COL.neg }} />net loss
							</span>
						) : null}
						<span><span className="mr-1 inline-block h-0.5 w-3 align-middle" style={{ background: COL.line }} />running total{base > 0 ? ' (% of capital)' : ''}</span>
					</span>
				)}
			</div>
		</div>
	)
}

function addDay(day: string, n: number): string {
	const d = new Date(`${day}T00:00:00Z`)
	d.setUTCDate(d.getUTCDate() + n)
	return d.toISOString().slice(0, 10)
}
