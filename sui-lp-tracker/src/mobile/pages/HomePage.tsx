import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import { useAppStore } from '@/store/appStore'
import { useWalletAuth } from '@/hooks/useWalletAuth'
import { WalletConnect } from '@/components/auth/WalletConnect'
import { formatUSDAdaptive } from '@/utils/formatting'
import { riskRowFigures, type OverviewRiskRow } from '@/pages/overviewLab/overviewRisk'
import type { AttentionItem } from '@/pages/overviewLab/overviewAttention'
import type { ValueChangeAnalysis } from '@/pages/overviewLab/overviewMetrics'
import { MoneyFlow } from '@/mobile/ui/MoneyFlow'
import { useMobileOverview } from '@/mobile/model/useMobileOverview'
import { formatOverviewAge, useServerOverview } from '@/mobile/model/useServerOverview'
import type { PortfolioChartHandle } from '@/components/portfolioHistory/PortfolioChart'
import { PortfolioChartLazy } from '@/components/portfolioHistory/PortfolioChartLazy'
import { ChartViewTabs } from '@/components/earnings/ChartViewTabs'
import { useChartView } from '@/components/earnings/useChartView'
import { EarningsDailyChart } from '@/components/earnings/EarningsDailyChart'
import type { TimeRange } from '@/hooks/usePortfolioHistory'
import type { OpenPosition } from '@/types'
import { PositionRangeBar } from '@/components/positions/PositionRangeBar'
import { ProtocolIcon } from '@/components/ui/ProtocolIcon'
import { classifyLpBand } from '@/pages/overviewLab/overviewMetrics'
import { isEmptyLpPosition } from '@/utils/lpLifecycle'
import { isNonClmmInventoryPosition } from '@/utils/unsupportedLp'
import { isCetusVaultPosition } from '@/utils/cetusVault'
import { positionValueUsd } from '@/utils/positionDerivedMetrics'

const RANGES: { id: TimeRange; label: string }[] = [
	{ id: '24h', label: '24h' },
	{ id: '7d', label: '7d' },
	{ id: '30d', label: '30d' },
	{ id: 'all', label: 'All' },
]

const card = 'rounded-2xl border border-slate-800 bg-slate-900/60'
const label = 'text-[11px] font-medium uppercase tracking-wider text-slate-500'

function Section({ title, right, children }: { title: ReactNode; right?: ReactNode; children: ReactNode }) {
	return (
		<section className="space-y-2">
			{title || right ? (
				<div className="flex items-center justify-between px-1">
					<h2 className="text-xs font-medium uppercase tracking-wider text-slate-400">{title}</h2>
					{right}
				</div>
			) : null}
			{children}
		</section>
	)
}

type HomeTotals = { net: number; wallet: number; lp: number; lending: number; unclaimed: number }
const TOTALS_KEY = (addr: string) => `suilp.home.totals.${addr.toLowerCase()}`

function readTotals(addr: string | null): HomeTotals | null {
	if (!addr) return null
	try {
		const raw = localStorage.getItem(TOTALS_KEY(addr))
		if (!raw) return null
		const j = JSON.parse(raw) as Partial<HomeTotals>
		const ok = (['net', 'wallet', 'lp', 'lending', 'unclaimed'] as const).every((k) => Number.isFinite(j[k]))
		return ok ? (j as HomeTotals) : null
	} catch {
		return null
	}
}

/** While loading, show last known value (dimmed) instead of an empty "…". */
function money(
	n: number | null | undefined,
	hide: boolean,
	loading = false,
	cached: number | null = null,
): string {
	if (hide) return '••••'
	if (loading) return cached != null ? formatUSDAdaptive(cached) : '…'
	if (n == null || !Number.isFinite(n)) return '—'
	return formatUSDAdaptive(n)
}

function DeltaChip({ analysis, hide }: { analysis: ValueChangeAnalysis; hide: boolean }) {
	if (!analysis.ok) return null
	const { abs, pct } = analysis.change
	const up = abs >= 0
	return (
		<span
			className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium tabular-nums ${
				up ? 'bg-emerald-500/15 text-emerald-300' : 'bg-red-500/15 text-red-300'
			}`}
		>
			{up ? '▲' : '▼'} {hide ? '••••' : formatUSDAdaptive(Math.abs(abs))} ({up ? '+' : ''}
			{pct.toFixed(2)}%) · 24h
		</span>
	)
}

const sevStyle: Record<AttentionItem['severity'], string> = {
	critical: 'border-red-500/50 bg-red-950/30',
	warn: 'border-yellow-500/40 bg-yellow-950/20',
	info: 'border-slate-700 bg-slate-900/60',
}
const sevDot: Record<AttentionItem['severity'], string> = {
	critical: 'bg-red-400',
	warn: 'bg-yellow-400',
	info: 'bg-sky-400',
}

function AttentionList({
	items,
	onOpen,
	loading = false,
}: {
	items: AttentionItem[]
	onOpen: (i: AttentionItem) => void
	loading?: boolean
}) {
	if (items.length === 0 && loading) {
		return (
			<div className={`${card} flex items-center gap-2 px-3 py-2.5 text-sm text-slate-400`}>
				<span className="h-2 w-2 rounded-full bg-slate-500" /> Checking…
			</div>
		)
	}
	if (items.length === 0) {
		return (
			<div className={`${card} flex items-center gap-2 px-3 py-2.5 text-sm text-emerald-300`}>
				<span className="h-2 w-2 rounded-full bg-emerald-400" /> All good — nothing to do
			</div>
		)
	}
	return (
		<div className="space-y-2">
			{items.map((it) => (
				<button
					key={it.id}
					type="button"
					onClick={() => onOpen(it)}
					className={`flex w-full items-center gap-3 rounded-xl border px-3 py-2.5 text-left active:opacity-80 ${sevStyle[it.severity]}`}
				>
					<span className={`h-2 w-2 shrink-0 rounded-full ${sevDot[it.severity]}`} />
					<span className="min-w-0 text-sm font-medium text-slate-100">{it.title}</span>
				</button>
			))}
		</div>
	)
}

const toneBg: Record<string, string> = {
	ok: '',
	warning: 'bg-yellow-500/10',
	p0: 'bg-red-500/15',
	muted: '',
}

/** Один рядок на позицію: назва · HF · ціна ліквідації · падіння до ліквідації. */
function RiskRows({ rows, suiPrice }: { rows: OverviewRiskRow[]; suiPrice: number | null }) {
	return (
		<div className={`${card} divide-y divide-slate-800 overflow-hidden`}>
			<div className="grid grid-cols-[1fr_3.2rem_4.2rem_3.4rem] gap-x-2 px-3 py-1.5 text-xs text-slate-400">
				<span />
				<span className="text-right">HF</span>
				<span className="text-right">Liq</span>
				<span className="text-right">Drop</span>
			</div>
			{rows.map((row) => {
				const f = riskRowFigures(row, suiPrice)
				const name = `${row.walletLabel === '—' ? '' : row.walletLabel + ' '}${
					row.stableLoop ? row.positionLabel : row.positionLabel
				}`.trim()
				return (
					<div
						key={row.id}
						className={`grid grid-cols-[1fr_3.2rem_4.2rem_3.4rem] items-center gap-x-2 px-3 py-2.5 text-sm ${toneBg[f.tone] ?? ''}`}
					>
						<span className="truncate text-slate-100">{name}</span>
						<span className={`text-right text-base font-semibold tabular-nums ${f.primaryClass}`}>
							{f.primaryText.replace(' rate', '')}
						</span>
						<span className={`text-right font-mono tabular-nums ${f.statusClass}`}>{f.suiLiqText}</span>
						<span className={`text-right font-mono tabular-nums ${f.statusClass}`}>{f.toLiqText}</span>
					</div>
				)
			})}
		</div>
	)
}

const BAND: Record<string, { text: string; cls: string }> = {
	in: { text: 'In', cls: 'bg-emerald-500/15 text-emerald-300' },
	near: { text: 'Near', cls: 'bg-amber-500/15 text-amber-300' },
	above: { text: 'Above', cls: 'bg-sky-500/15 text-sky-300' },
	below: { text: 'Below', cls: 'bg-violet-500/15 text-violet-300' },
}

/** Funded LP positions with their range bar, so it is clear at a glance where each one sits. */
function LpRangeList({ rows, hide, onOpen }: { rows: OpenPosition[]; hide: boolean; onOpen: (p: OpenPosition) => void }) {
	return (
		<div className="divide-y divide-slate-800/80">
			{rows.map((p) => {
				const band = BAND[classifyLpBand(p)]
				const bar = p.protocol !== 'aftermath' && p.protocol !== 'flowx'
				return (
					<button
						key={p.id}
						type="button"
						onClick={() => onOpen(p)}
						className="block w-full px-1 py-2.5 text-left active:bg-slate-800/60"
					>
						<span className="flex items-center gap-2">
							<ProtocolIcon protocol={p.protocol} size={16} />
							<span className="min-w-0 flex-1 truncate text-sm font-medium text-slate-100">{p.pair}</span>
							{band ? (
								<span className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium ${band.cls}`}>{band.text}</span>
							) : null}
							<span className="w-20 shrink-0 text-right text-sm font-semibold tabular-nums text-slate-100">
								{hide ? '••••' : formatUSDAdaptive(positionValueUsd(p))}
							</span>
						</span>
						{bar ? (
							<span className="mt-1.5 block">
								<PositionRangeBar p={p} />
							</span>
						) : null}
					</button>
				)
			})}
		</div>
	)
}

/** Current mix of capital: one thin bar + legend. */
function AllocationBar({ wallet, lp, lending, hide }: { wallet: number; lp: number; lending: number; hide: boolean }) {
	const parts = [
		{ name: 'Wallet', v: Math.max(0, wallet), cls: 'bg-orange-400' },
		{ name: 'LP', v: Math.max(0, lp), cls: 'bg-sky-400' },
		{ name: 'Lending', v: Math.max(0, lending), cls: 'bg-emerald-400' },
	]
	const sum = parts.reduce((a, p) => a + p.v, 0)
	if (!(sum > 0)) return null
	return (
		<div className="mt-2 space-y-1.5 px-1">
			<div className="flex h-1.5 overflow-hidden rounded-full bg-slate-800">
				{parts.map((p) => (p.v > 0 ? <span key={p.name} className={p.cls} style={{ width: `${(p.v / sum) * 100}%` }} /> : null))}
			</div>
			<div className="flex flex-wrap gap-x-3 text-[11px] text-slate-400">
				{parts.map((p) => {
					const pct = (p.v / sum) * 100
					return (
						<span key={p.name} className="inline-flex items-center gap-1">
							<span className={`h-1.5 w-1.5 rounded-full ${p.cls}`} />
							{p.name} {hide ? '' : pct < 1 && pct > 0 ? '<1%' : `${pct.toFixed(0)}%`}
						</span>
					)
				})}
			</div>
		</div>
	)
}

function Tile({ name, value, sub }: { name: string; value: string; sub?: string | null }) {
	return (
		<div className={`${card} px-3 py-2`}>
			<p className="text-xs text-slate-400">{name}</p>
			<p className="text-lg font-semibold tabular-nums text-slate-100">{value}</p>
			{sub ? <p className="truncate text-[10px] tabular-nums text-slate-500">{sub}</p> : null}
		</div>
	)
}

export function HomePage() {
	const navigate = useNavigate()
	const { isConnected } = useWalletAuth()
	const setActiveTab = useAppStore((s) => s.setActiveTab)
	const m = useMobileOverview()
	const [hide, setHide] = useState(false)
	const [chartView, setChartView] = useChartView()
	const chartRef = useRef<PortfolioChartHandle>(null)
	const openPositions = useAppStore((s) => s.openPositions)
	const lpRows = useMemo(
		() =>
			openPositions
				.filter((p) => !isNonClmmInventoryPosition(p) && !isEmptyLpPosition(p) && !isCetusVaultPosition(p))
				.sort((a, b) => positionValueUsd(b) - positionValueUsd(a)),
		[openPositions],
	)

	const loadingOf = (id: string) => m.sources.some((x) => x.id === id && x.status === 'loading')
	const busyWallet = loadingOf('wallet')
	const busyLp = loadingOf('lp')
	const busyLending = loadingOf('lending')
	const busy = busyWallet || busyLp || busyLending
	const nwNow = m.kpis.netWorth
	const addrKey = m.walletAddr
	const localCached = useMemo(() => readTotals(addrKey), [addrKey])
	const server = useServerOverview(addrKey)
	const serverOverview = server.status === 'ready' && !server.stale ? server.overview : null
	const cached: HomeTotals | null = serverOverview
		? {
				net: serverOverview.net,
				wallet: serverOverview.walletUSD,
				lp: serverOverview.lpUSD,
				lending: serverOverview.lendingNetUSD,
				unclaimed: serverOverview.claimableUSD ?? serverOverview.unclaimedUSD ?? 0,
			}
		: localCached
	const overviewAge = formatOverviewAge(serverOverview ? server.computedAt : null)
	const unclaimedNow = m.claimable.total
	useEffect(() => {
		if (busy || !addrKey || !nwNow) return
		const t: HomeTotals = {
			net: nwNow.totalNetUSD,
			wallet: nwNow.walletAssetsUSD,
			lp: nwNow.openLpUSD,
			lending: nwNow.netLendingUSD,
			unclaimed: unclaimedNow ?? 0,
		}
		if (!Object.values(t).every((v) => Number.isFinite(v))) return
		try {
			localStorage.setItem(TOTALS_KEY(addrKey), JSON.stringify(t))
		} catch {
			/* storage unavailable */
		}
	}, [busy, addrKey, nwNow, unclaimedNow])

	if (!isConnected && !m.manualViewAddress) {
		return (
			<main className="space-y-4 px-4 py-8">
				<h1 className="text-xl font-semibold text-slate-100">Sui LP &amp; Lending</h1>
				<p className="text-sm text-slate-400">
					Connect a wallet or paste an address (view only) to see your portfolio.
				</p>
				<div className={`${card} p-4`}>
					<WalletConnect />
				</div>
			</main>
		)
	}

	const nw = m.kpis.netWorth
	const liveCounts = m.filterCounts
	const serverRanges = serverOverview?.ranges
	const serverRangeAll = serverRanges
		? serverRanges.in + serverRanges.near + serverRanges.above + serverRanges.below
		: 0
	const c =
		busyLp && liveCounts.all === 0 && serverRanges && serverRangeAll > 0
			? {
					...liveCounts,
					...serverRanges,
					all: serverRangeAll,
				}
			: liveCounts
	const go = (tab: 'lp' | 'lending') => {
		setActiveTab(tab)
		navigate('/home')
	}
	const openAttention = (it: AttentionItem) => {
		if (it.href) navigate(it.href)
		else go('lp')
	}

	return (
		<main className="space-y-5 px-4 pb-6 pt-4">
			{m.lastLoadError || (m.walletBalancesStatus === 'error' && m.walletBalancesError) ? (
				<div
					role="alert"
					className="rounded-xl border border-amber-700/40 bg-amber-950/35 px-3 py-2 text-xs text-amber-100"
				>
					Some data failed to load — {m.lastLoadError ?? m.walletBalancesError}
				</div>
			) : null}

			{/* Net worth */}
			<div className="space-y-2">
				<div className="flex items-center justify-between">
					<p className={label}>Net worth</p>
					<button
						type="button"
						onClick={() => setHide((v) => !v)}
						className="rounded-full border border-slate-700 px-3 py-1 text-xs text-slate-300 active:bg-slate-800"
					>
						{hide ? 'Show' : 'Hide'}
					</button>
				</div>
				<p
					className={`text-4xl font-semibold tabular-nums tracking-tight text-slate-50 ${busy ? 'opacity-60' : ''}`}
				>
					{!hide && !busy && nw?.totalNetUSD != null && Number.isFinite(nw.totalNetUSD) ? (
						<MoneyFlow value={nw.totalNetUSD} />
					) : (
						money(nw?.totalNetUSD, hide, busy, cached?.net ?? null)
					)}
				</p>
				{overviewAge && busy ? (
					<p className="text-[11px] text-slate-500">{overviewAge}</p>
				) : null}
				<DeltaChip analysis={m.delta24h} hide={hide} />
			</div>

			{/* Breakdown */}
			<Section title="">
				<div className="grid grid-cols-2 gap-2">
					<Tile name="Wallet" value={money(nw?.walletAssetsUSD, hide, busyWallet, cached?.wallet ?? null)} />
					<Tile name="LP value" value={money(nw?.openLpUSD, hide, busyLp, cached?.lp ?? null)} />
					<Tile name="Net lending" value={money(nw?.netLendingUSD, hide, busyLending, cached?.lending ?? null)} />
					<Tile
						name="Unclaimed"
						value={money(m.claimable.total, hide, busyLp || busyLending, cached?.unclaimed ?? null)}
						sub={
							hide || busyLp || busyLending
								? null
								: (
										[
											['LP', m.claimable.lp],
											['Vault', m.claimable.vault],
											['Lending', m.claimable.lending],
										] as const
									)
										.filter(([, v]) => v >= 0.01)
										.map(([k, v]) => `${k} ${formatUSDAdaptive(v)}`)
										.join(' · ')
						}
					/>
				</div>
				<AllocationBar
					wallet={nw?.walletAssetsUSD ?? cached?.wallet ?? 0}
					lp={nw?.openLpUSD ?? cached?.lp ?? 0}
					lending={nw?.netLendingUSD ?? cached?.lending ?? 0}
					hide={hide}
				/>
			</Section>

			{/* Attention */}
			<Section title={`Attention${m.attention.length ? ` · ${m.attention.length}` : ''}`}>
				<AttentionList items={m.attention} onOpen={openAttention} loading={busy} />
			</Section>

			{/* Lending risk */}
			{m.riskRows.length > 0 ? (
				<Section title="Lending">
					<RiskRows rows={m.riskRows} suiPrice={m.suiPriceUsd} />
				</Section>
			) : null}

			{/* LP status */}
			<Section
				title={
					c.all > 0 ? (
						<span>
							LP positions <span className="text-slate-300">{c.in + c.near}</span>
							<span className="text-slate-600"> / {c.all}</span>
							<span className="ml-1 normal-case tracking-normal text-slate-600">in range</span>
						</span>
					) : (
						'LP positions'
					)
				}
				right={
					<button type="button" onClick={() => go('lp')} className="text-xs text-sky-400">
						Open →
					</button>
				}
			>
				<div className={`${card} space-y-3 p-4`}>
					{c.all > 0 ? (
						<>
							<div className="flex h-2 overflow-hidden rounded-full bg-slate-800">
								{[
									{ n: c.in, cls: 'bg-emerald-400' },
									{ n: c.near, cls: 'bg-amber-400' },
									{ n: c.above, cls: 'bg-sky-400' },
									{ n: c.below, cls: 'bg-violet-400' },
								].map((p, i) =>
									p.n > 0 ? (
										<span key={i} className={p.cls} style={{ width: `${(p.n / c.all) * 100}%` }} />
									) : null,
								)}
							</div>
							<div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-300">
								<span><b className="text-emerald-300">{c.in}</b> in range</span>
								<span><b className="text-amber-300">{c.near}</b> near edge</span>
								<span><b className="text-sky-300">{c.above}</b> above</span>
								<span><b className="text-violet-300">{c.below}</b> below</span>
							</div>
							{lpRows.length > 0 ? (
								<LpRangeList rows={lpRows} hide={hide} onOpen={(p) => navigate(`/lp/position/${p.id}`)} />
							) : null}
						</>
					) : (
						<p className="text-sm text-slate-500">{busyLp ? 'Loading…' : 'No open LP positions.'}</p>
					)}
				</div>
			</Section>

			{/* Chart */}
			<Section
				title={
					<ChartViewTabs
						view={chartView}
						onChange={setChartView}
						firstLabel="History"
						className="normal-case tracking-normal"
					/>
				}
				right={
					chartView === 'earnings' ? null : (
						<div className="flex gap-1">
							{RANGES.map((r) => (
								<button
									key={r.id}
									type="button"
									onClick={() => m.history.setRange(r.id)}
									className={`rounded-full px-2.5 py-1 text-xs ${
										m.history.range === r.id
											? 'bg-sky-500/20 text-sky-300'
											: 'text-slate-400 active:bg-slate-800'
									}`}
								>
									{r.label}
								</button>
							))}
						</div>
					)
				}
			>
				{chartView === 'earnings' ? (
					<div className={`${card} p-3`}>
						<EarningsDailyChart walletAddr={m.walletAddr} hideAmounts={hide} height={200} showTitle={false} />
					</div>
				) : (
					<div className={`${card} p-2`}>
						<PortfolioChartLazy
							fallbackHeight={260}
							ref={chartRef}
							snapshots={m.history.snapshots}
							range={m.history.range}
							hasAnyHistory={m.history.allSnapshots.length > 0}
							mode="total"
							viewKey={m.walletAddr ?? ''}
							componentsAvailable={m.componentsAvailable}
							hideAmounts={hide}
							loading={m.history.isLoading}
							showMeta={false}
						/>
					</div>
				)}
			</Section>
		</main>
	)
}
