import { Fragment, useEffect, useMemo, useRef, useState } from 'react'
import { isNonClmmInventoryPosition } from '@/utils/unsupportedLp'
import { useNavigate } from 'react-router-dom'
import { useCurrentAccount } from '@mysten/dapp-kit-react'
import { useShallow } from 'zustand/react/shallow'
import { PageShell } from '@/components/ui/PageShell'
import { MetricValueWithPartial } from '@/components/ui/PartialDataMark'
import { PositionRangeBar } from '@/components/positions/PositionRangeBar'
import { rangeBarToneForCascade } from '@/utils/rangeBarTone'
import { ProtocolIcon } from '@/components/ui/ProtocolIcon'
import { Tooltip } from '@/components/ui/Tooltip'
import { useAppStore } from '@/store/appStore'
import { useWalletAuth } from '@/hooks/useWalletAuth'
import { usePortfolioHistory, type TimeRange } from '@/hooks/usePortfolioHistory'
import { useLiveSnapshot } from '@/hooks/useLiveSnapshot'
import { withLiveEndpoint } from '@/utils/liveSnapshot'
import { getEffectiveWalletAddress } from '@/utils/walletAddress'
import {
	CURRENT_LENDING_HF_THRESHOLDS,
	formatHealthFactor,
	healthFactorColorClass,
} from '@/config/lendingHealthFactorThresholds'
import { formatUSD, formatUSDAdaptive } from '@/utils/formatting'
import { isNativeSuiCoinType } from '@/utils/suiCoinType'
import { coverageIsPartial, aggregateOpenMetrics } from '@/utils/aggregateOpenMetrics'
import { claimableNow } from '@/utils/claimable'
import { isCompensationCertificate, isEmptyLpPosition } from '@/utils/lpLifecycle'
import { isCetusVaultPosition } from '@/utils/cetusVault'
import { isCurrentMultiplyVaultPosition } from '@/utils/currentMultiplyVault'
import { positionValueUsdOrNull, unclaimedIncomeUsdOrNull } from '@/utils/positionDerivedMetrics'
import type { OpenPosition } from '@/types'
import { groupRememberedCascades } from '@/pages/autopilot/groupRememberedCascades'
import {
	buildOverviewKpis,
	classifyLpBand,
	classifyCascadeBand,
	collapseExposureForChart,
	computeProtocolAllocation,
	countLpFilters,
	analyzeValueChangeForRange,
	formatSharePct,
	type CascadeBand,
	type LpFilterCounts,
} from '@/pages/overviewLab/overviewMetrics'
import { buildOverviewRiskRows, lowestCurrentHealthFactor } from '@/pages/overviewLab/overviewRisk'
import { useWatchWalletRiskBooks } from '@/pages/overviewLab/useWatchWalletRiskBooks'
import { useOverviewSources } from '@/pages/overviewLab/useOverviewSources'
import { labelAmountOrStale } from '@/pages/overviewLab/overviewSourceStatus'
import { DataFreshnessHint } from '@/pages/overviewLab/DataFreshnessHint'
import { OverviewRiskStrip } from '@/pages/overviewLab/OverviewRiskStrip'
import {
	buildCurrentMarketAttentionItems,
	buildLendingAttentionItems,
	buildRangeExceptionItems,
	mergeAttentionItems,
	orderOverviewAttention,
	staleAttentionLabel,
} from '@/pages/overviewLab/overviewAttention'
import type { ChartMode, PortfolioChartHandle } from '@/components/portfolioHistory/PortfolioChart'
import { PortfolioChartLazy } from '@/components/portfolioHistory/PortfolioChartLazy'
import { EarningsDailyChart } from '@/components/earnings/EarningsDailyChart'
import { ChartViewTabs } from '@/components/earnings/ChartViewTabs'
import { useChartView } from '@/components/earnings/useChartView'
import { ValueChangeCardsRow } from '@/components/portfolioHistory/ValueChangeCard'
import { PortfolioHistoryMeta } from '@/components/portfolioHistory/PortfolioHistoryMeta'
import { isChartableSnapshot } from '@/utils/snapshotCompleteness'
import { livePortfolioParts } from '@/utils/portfolioSnapshotBuild'
import '@/pages/overviewLab/overviewLab.css'

const RANGES: { id: TimeRange; label: string }[] = [
	{ id: '24h', label: '24h' },
	{ id: '7d', label: '7d' },
	{ id: '30d', label: '30d' },
	{ id: 'all', label: 'All' },
]

type LpFilter = 'all' | 'in' | 'above' | 'below' | 'near' | 'empty' | 'unknown'

function money(n: number | null | undefined, hide: boolean): string {
	if (hide) return '••••'
	if (n == null || !Number.isFinite(n)) return '—'
	return formatUSDAdaptive(n)
}

function protocolLabel(p: string): string {
	if (p === 'bluefin') return 'Bluefin'
	if (p === 'cetus') return 'Cetus'
	if (p === 'mmt' || p === 'momentum') return 'Momentum'
	if (p === 'turbos') return 'Turbos'
	if (p === 'aftermath') return 'Aftermath'
	if (p === 'current-multiply') return 'Current Multiply'
	if (p === 'current-vault') return 'Current vault'
	if (p === 'haedal-vault') return 'Haedal vault'
	if (p === 'cetus-vault') return 'Cetus vault'
	return p
}

/** Vaults borrow the brand icon of the protocol that runs them. */
function protocolIconKey(p: string): string {
	if (p === 'current-multiply' || p === 'current-vault') return 'current'
	if (p === 'haedal-vault') return 'haedal'
	if (p === 'cetus-vault') return 'cetus'
	return p
}

/** Thin alias — classifyLpBand is imported and used directly throughout. */
const lpBand = classifyLpBand

function StatusPill({ band }: { band: CascadeBand }) {
	const label =
		band === 'in'
			? 'In'
			: band === 'near'
				? 'Near'
				: band === 'above'
					? 'Above'
					: band === 'below'
						? 'Below'
						: band === 'mixed'
							? 'Mixed'
							: band === 'empty'
								? 'Empty'
								: 'Unknown'
	return <span className={`overview-lab__pill overview-lab__pill--${band}`}>{label}</span>
}

type LpDisplayRow = {
	id: string
	label: string
	protocol: OpenPosition['protocol']
	band: CascadeBand
	value: number | null
	valuePartial: boolean
	unclaimed: number | null
	unclaimedPartial: boolean
	members: OpenPosition[]
	hrefId: string
	isCascade: boolean
}

/** Range bar for a row: the position itself, or the union of a cascade's bands (as in the LP tab). */
function RowRangeBar({ row }: { row: LpDisplayRow }) {
	if (row.protocol === 'aftermath' || row.protocol === 'flowx') return <span className="text-xs text-slate-600">—</span>
	if (!row.isCascade || row.members.length <= 1) {
		const m = row.members[0]
		return m ? <PositionRangeBar p={m} /> : null
	}
	const head = row.members.find((m) => !isEmptyLpPosition(m)) ?? row.members[0]!
	const tone = rangeBarToneForCascade(row.members)
	const union: OpenPosition = {
		...head,
		id: `${row.id}:range`,
		tickLower: Math.min(...row.members.map((m) => Math.min(m.tickLower, m.tickUpper))),
		tickUpper: Math.max(...row.members.map((m) => Math.max(m.tickLower, m.tickUpper))),
		status: tone === 'out' ? 'out_of_range' : 'in_range',
		priceRangeOverride: undefined,
	}
	return <PositionRangeBar p={union} tone={tone} />
}

function FilterShareBar({ counts }: { counts: LpFilterCounts }) {
	if (counts.all <= 0) return null
	const parts = [
		{ key: 'in', n: counts.in, className: 'bg-emerald-400/80' },
		{ key: 'near', n: counts.near, className: 'bg-amber-400/80' },
		{ key: 'above', n: counts.above, className: 'bg-sky-400/70' },
		{ key: 'below', n: counts.below, className: 'bg-violet-400/70' },
	]
	return (
		<div className="overview-lab__filter-share" aria-hidden>
			{parts.map((part) =>
				part.n > 0 ? (
					<span key={part.key} className={part.className} style={{ width: `${(part.n / counts.all) * 100}%` }} />
				) : null,
			)}
		</div>
	)
}

function OverviewPositions({
	rows,
	filterCounts,
	lpFilter,
	onFilter,
	hideAmounts,
	onOpen,
}: {
	rows: readonly LpDisplayRow[]
	filterCounts: LpFilterCounts
	lpFilter: LpFilter
	onFilter: (next: LpFilter) => void
	hideAmounts: boolean
	onOpen: (id: string) => void
}) {
	const [openIds, setOpenIds] = useState<Record<string, boolean>>({})
	const filters = [
		{ id: 'all' as const, label: `All (${filterCounts.all})` },
		{ id: 'in' as const, label: `In (${filterCounts.in})` },
		{ id: 'near' as const, label: `Near (${filterCounts.near})` },
		{ id: 'above' as const, label: `Above (${filterCounts.above})` },
		{ id: 'below' as const, label: `Below (${filterCounts.below})` },
		{ id: 'empty' as const, label: `Empty (${filterCounts.empty})` },
	]
	return (
		<section className="overview-lab__panel overview-lab__enter overview-lab__enter--4 overflow-hidden">
			<div className="px-3 py-2.5 sm:px-4">
				<div className="overview-lab__filter-row">
					{filters.map((filter) => (
						<button
							key={filter.id}
							type="button"
							className={`overview-lab__filter${lpFilter === filter.id ? ' overview-lab__filter--on' : ''}`}
							aria-pressed={lpFilter === filter.id}
							onClick={() => onFilter(filter.id)}
						>
							{filter.label}
						</button>
					))}
					{filterCounts.unknown > 0 ? (
						<button
							type="button"
							className={`overview-lab__filter${lpFilter === 'unknown' ? ' overview-lab__filter--on' : ''}`}
							aria-pressed={lpFilter === 'unknown'}
							onClick={() => onFilter('unknown')}
						>
							Unknown ({filterCounts.unknown})
						</button>
					) : null}
				</div>
			</div>
			<FilterShareBar counts={filterCounts} />
			{rows.length === 0 ? (
				<p className="px-4 py-6 text-sm text-slate-500">No positions in this filter.</p>
			) : (
				<table className="rt-cards overview-lab__lp-table">
					{/* Fixed widths: switching filters must not make the columns jump. */}
					<colgroup>
						<col style={{ width: '22%' }} />
						<col style={{ width: '13%' }} />
						<col style={{ width: '9%' }} />
						<col style={{ width: '30%' }} />
						<col style={{ width: '13%' }} />
						<col style={{ width: '13%' }} />
					</colgroup>
					<thead>
						<tr>
							<th>Pair</th>
							<th>Protocol</th>
							<th>Status</th>
							<th>Range</th>
							<th className="num">Value</th>
							<th className="num">Unclaimed</th>
						</tr>
					</thead>
					<tbody>
						{rows.map((row) => {
							const expanded = row.isCascade && openIds[row.id] === true
							return (
								<Fragment key={row.id}>
									<tr>
										<td>
											<span className="flex min-w-0 items-center gap-1.5">
												{row.isCascade && row.members.length > 1 ? (
													<button
														type="button"
														className="w-4 shrink-0 text-left text-xs text-slate-400"
														aria-expanded={expanded}
														aria-label={expanded ? 'Collapse cascade' : 'Expand cascade'}
														onClick={() =>
															setOpenIds((current) => ({ ...current, [row.id]: !current[row.id] }))
														}
													>
														{expanded ? '▾' : '▸'}
													</button>
												) : (
													<span className="inline-block w-4 shrink-0" />
												)}
												<button
													type="button"
													className="truncate text-left text-sm font-medium text-slate-200 hover:text-sky-300"
													onClick={() => onOpen(row.hrefId)}
												>
													{row.label}
												</button>
											</span>
										</td>
										<td data-label="Protocol" className="text-xs text-slate-400">
											<span className="inline-flex items-center gap-1.5">
												<ProtocolIcon protocol={row.protocol} size={13} />
												{protocolLabel(row.protocol)}
											</span>
										</td>
										<td data-label="Status">
											<StatusPill band={row.band} />
										</td>
										<td data-label="Range" className="overview-lab__range-cell">
											<RowRangeBar row={row} />
										</td>
										<td data-label="Value" className="num overview-lab__money tabular-nums text-sm text-slate-200">
											{row.valuePartial ? (
												<MetricValueWithPartial value={money(row.value, hideAmounts)} partial />
											) : (
												money(row.value, hideAmounts)
											)}
										</td>
										<td data-label="Unclaimed" className="num overview-lab__money tabular-nums text-xs text-slate-400">
											{row.unclaimedPartial ? (
												<MetricValueWithPartial value={money(row.unclaimed, hideAmounts)} partial />
											) : (
												money(row.unclaimed, hideAmounts)
											)}
										</td>
									</tr>
									{expanded
										? row.members.map((member) => (
												<tr key={`${row.id}:${member.id}`} className="child">
													<td className="pl-8 text-sm text-slate-300">
														<button
															type="button"
															className="hover:text-sky-300"
															onClick={() => onOpen(member.id)}
														>
															{member.tokenA}/{member.tokenB}
														</button>
													</td>
													<td data-label="Protocol" className="text-xs text-slate-500">{protocolLabel(member.protocol)}</td>
													<td data-label="Status">
														<StatusPill band={lpBand(member)} />
													</td>
													<td data-label="Range" className="overview-lab__range-cell">
														{member.protocol === 'aftermath' || member.protocol === 'flowx' ? null : (
															<PositionRangeBar p={member} />
														)}
													</td>
													<td data-label="Value" className="num overview-lab__money tabular-nums text-sm text-slate-300">
														{money(positionValueUsdOrNull(member), hideAmounts)}
													</td>
													<td data-label="Unclaimed" className="num overview-lab__money tabular-nums text-xs text-slate-500">
														{money(unclaimedIncomeUsdOrNull(member), hideAmounts)}
													</td>
												</tr>
											))
										: null}
								</Fragment>
							)
						})}
					</tbody>
				</table>
			)}
		</section>
	)
}

function useAuroraActive(): boolean {
	const [visible, setVisible] = useState(
		() => typeof document === 'undefined' || document.visibilityState === 'visible',
	)
	useEffect(() => {
		const onVis = () => setVisible(document.visibilityState === 'visible')
		document.addEventListener('visibilitychange', onVis)
		return () => document.removeEventListener('visibilitychange', onVis)
	}, [])
	const reduced =
		typeof window !== 'undefined' &&
		window.matchMedia('(prefers-reduced-motion: reduce)').matches
	return visible && !reduced
}

export function OverviewLabPage() {
	const navigate = useNavigate()
	const account = useCurrentAccount()
	const { isConnected } = useWalletAuth()
	const [hideAmounts, setHideAmounts] = useState(false)
	const [chartMode, setChartMode] = useState<ChartMode>('total')
	const [viewportModified, setViewportModified] = useState(false)
	const chartRef = useRef<PortfolioChartHandle>(null)
	const [chartView, setChartView] = useChartView()
	const [addrEpoch, setAddrEpoch] = useState(0)
	const [lpFilter, setLpFilter] = useState<LpFilter>('all')

	const manualViewAddress = useAppStore((s) => s.manualViewAddress)
	const walletAddr = getEffectiveWalletAddress(manualViewAddress, account?.address ?? null)
	const auroraOn = useAuroraActive()
	const sources = useOverviewSources()

	const {
		netWorth,
		openPositions: allOpenPositions,
		tokenBalances,
		lendingSnapshot,
		naviSnapshot,
		currentSnapshot,
		suilendSnapshot,
		scallopSnapshot,
		isLoadingLending,
		isLoadingPositions,
		lastLoadError,
		lendingError,
		walletBalancesStatus,
		walletBalancesError,
		positionEvents,
		setActiveTab,
	} = useAppStore(
		useShallow((s) => ({
			netWorth: s.netWorth,
			openPositions: s.openPositions,
			tokenBalances: s.tokenBalances,
			lendingSnapshot: s.lendingSnapshot,
			naviSnapshot: s.naviSnapshot,
			currentSnapshot: s.currentSnapshot,
			suilendSnapshot: s.suilendSnapshot,
			scallopSnapshot: s.scallopSnapshot,
			isLoadingLending: s.isLoadingLending,
			isLoadingPositions: s.isLoadingPositions,
			lastLoadError: s.lastLoadError,
			lendingError: s.lendingError,
			walletBalancesStatus: s.walletBalancesStatus,
			walletBalancesError: s.walletBalancesError,
			positionEvents: s.positionEvents,
			setActiveTab: s.setActiveTab,
		})),
	)

	// Inventory stubs (unsupported / staking) are not LP positions: keep them out of tables, counts and value coverage.
	const openPositions = useMemo(
		() => allOpenPositions.filter((p) => !isNonClmmInventoryPosition(p) && !isCompensationCertificate(p)),
		[allOpenPositions],
	)

	const {
		snapshots,
		allSnapshots,
		isLoading: histLoading,
		hasLoadedOnce: histLoadedOnce,
		loadError: histLoadError,
		range,
		setRange,
		reload: reloadHistory,
	} = usePortfolioHistory()

	const liveParts = useAppStore(
		useShallow((s) =>
			livePortfolioParts({
				netWorth: s.netWorth,
				openPositions: s.openPositions,
				lendingSnapshot: s.lendingSnapshot,
				naviSnapshot: s.naviSnapshot,
				currentSnapshot: s.currentSnapshot,
				isLoadingBalances: s.isLoadingBalances,
				isLoadingPositions: s.isLoadingPositions,
				isLoadingLending: s.isLoadingLending,
				walletBalancesStatus: s.walletBalancesStatus,
				walletBalancesError: s.walletBalancesError,
				lendingError: s.lendingError,
				positionsError: s.positionsError,
				lastLoadError: s.lastLoadError,
			}),
		),
	)

	useEffect(() => {
		setAddrEpoch((n) => n + 1)
		setLpFilter('all')
		setHideAmounts(false)
		setChartMode('total')
		setViewportModified(false)
	}, [walletAddr])

	const kpis = useMemo(
		() =>
			buildOverviewKpis({
				netWorth,
				openPositions,
				walletBalances: tokenBalances,
				lendingSnaps: [lendingSnapshot, naviSnapshot, currentSnapshot],
				positionEvents,
			}),
		[
			netWorth,
			openPositions,
			tokenBalances,
			lendingSnapshot,
			naviSnapshot,
			currentSnapshot,
			positionEvents,
			addrEpoch,
		],
	)

	const chartableAll = useMemo(
		() => allSnapshots.filter((s) => isChartableSnapshot(s)),
		[allSnapshots],
	)
	const liveSnapshot = useLiveSnapshot(walletAddr)
	const deltaSeries = useMemo(
		() => withLiveEndpoint(chartableAll, liveSnapshot),
		[chartableAll, liveSnapshot],
	)
	const delta24h = useMemo(() => analyzeValueChangeForRange(deltaSeries, '24h'), [deltaSeries])
	const delta7d = useMemo(() => analyzeValueChangeForRange(deltaSeries, '7d'), [deltaSeries])
	const delta30d = useMemo(() => analyzeValueChangeForRange(deltaSeries, '30d'), [deltaSeries])
	const componentsAvailable = useMemo(() => {
		const usable = chartableAll.filter(
			(s) =>
				Number.isFinite(s.walletUSD) &&
				Number.isFinite(s.lpUSD) &&
				Number.isFinite(s.aftermathUSD) &&
				Number.isFinite(s.lendingNetUSD),
		)
		return usable.length >= 2
	}, [chartableAll])

	const exposureChart = collapseExposureForChart(kpis.exposure)
	const exposureSum = exposureChart.rows.reduce((s, r) => s + r.usd, 0)

	const filterCounts = useMemo(() => countLpFilters(openPositions), [openPositions])

	/** LP by Protocol computed from active positions. */
	const protocolAlloc = useMemo(
		() => computeProtocolAllocation(openPositions),
		[openPositions],
	)
	const protocolAllocSum = protocolAlloc.reduce((s, p) => s + (p.usd ?? 0), 0)

	/** Display rows: cascade headers collapse members; values sum via aggregateOpenMetrics. */
	const lpDisplay = useMemo(() => {
		const groups = groupRememberedCascades(openPositions)
		type Row = {
			id: string
			label: string
			protocol: OpenPosition['protocol']
			band: CascadeBand
			value: number | null
			valuePartial: boolean
			unclaimed: number | null
			unclaimedPartial: boolean
			members: OpenPosition[]
			hrefId: string
			isCascade: boolean
		}
		const rows: Row[] = []
		for (const g of groups) {
			const members = g.members
			if (members.every((m) => isCetusVaultPosition(m) || isCurrentMultiplyVaultPosition(m))) continue
			const active = members.filter((m) => !isEmptyLpPosition(m) && !isCetusVaultPosition(m))
			const pool = members.filter((m) => {
				const b = lpBand(m)
				if (lpFilter === 'all') return b !== 'empty' // Unknown stays; Empty has its own filter
				if (lpFilter === 'empty') return b === 'empty'
				if (lpFilter === 'unknown') return b === 'unknown'
				if (lpFilter === 'in') return b === 'in'
				if (lpFilter === 'near') return b === 'near'
				if (lpFilter === 'above') return b === 'above'
				if (lpFilter === 'below') return b === 'below'
				return false
			})
			if (pool.length === 0) continue

			if (g.kind === 'cascade' && active.length >= 1) {
				const focus = pool.length ? pool : active
				const agg = aggregateOpenMetrics(focus)
				const band = classifyCascadeBand(focus)
				const head = focus.find((m) => !isEmptyLpPosition(m)) ?? focus[0]!
				// Label: show ratio when filtered subset is smaller than all active
				const focusActive = focus.filter((m) => !isEmptyLpPosition(m))
				const label =
					focusActive.length < active.length
						? `${head.tokenA}/${head.tokenB} · Cascade ${focusActive.length} of ${active.length}`
						: `${head.tokenA}/${head.tokenB} · Cascade ${focus.length}`
				rows.push({
					id: g.id,
					label,
					protocol: head.protocol,
					band,
					value: agg.totalValueUsd,
					valuePartial: coverageIsPartial(agg.valueCoverage),
					unclaimed: agg.totalUnclaimedUsd,
					unclaimedPartial: coverageIsPartial(agg.unclaimedCoverage),
					members: focus,
					hrefId: head.id,
					isCascade: true,
				})
			} else {
				for (const m of pool) {
					const b = lpBand(m)
					rows.push({
						id: m.id,
						label: `${m.tokenA}/${m.tokenB}`,
						protocol: m.protocol,
						band: b,
						value: positionValueUsdOrNull(m),
						valuePartial: false,
						unclaimed: unclaimedIncomeUsdOrNull(m),
						unclaimedPartial: false,
						members: [m],
						hrefId: m.id,
						isCascade: false,
					})
				}
			}
		}
		return rows.sort((a, b) => (b.value ?? -Infinity) - (a.value ?? -Infinity))
	}, [openPositions, lpFilter])

	/** Lending totals — sum only present snapshots; null when none loaded and not loading. */
	const lendingSnaps = [lendingSnapshot, naviSnapshot, currentSnapshot, suilendSnapshot, scallopSnapshot]
	const anyLendingLoaded = lendingSnaps.some((s) => s != null)
	const claimable = claimableNow(kpis.unclaimedUSD, openPositions, lendingSnaps)

	function sumLendingField(getter: (s: typeof lendingSnapshot) => number | null | undefined): number | null {
		if (!anyLendingLoaded && !isLoadingLending) return null
		const vals = lendingSnaps
			.map(getter)
			.filter((v): v is number => Number.isFinite(v as number))
		return vals.length > 0 ? vals.reduce((a, b) => a + b, 0) : null
	}

	// Headline total must not show a half-loaded figure (e.g. $6k before lending arrives) as if it were final.
	// (AlphaLend answers first with an empty snapshot while Current is still loading, so "any loaded" is not enough.)
	const lendingStillLoading = isLoadingLending && lendingSnaps.some((s) => s == null)
	// LP protocols answer one by one (Bluefin first, Cetus/vaults later): until positions settle once, the total is partial.
	// Later background refreshes must not flip it back to "…".
	const positionsSettledRef = useRef(false)
	if (!isLoadingPositions) positionsSettledRef.current = true
	const netWorthPending =
		lendingStillLoading || (isLoadingPositions && !positionsSettledRef.current)
	const lendingNet = sumLendingField((s) => s?.netValueUSD)
	const lendingSupplied = sumLendingField((s) => s?.totalSuppliedUSD)
	const lendingDebt = sumLendingField((s) => s?.totalBorrowedUSD)
	const lendingPartial =
		!!lendingError || (anyLendingLoaded && lendingSnaps.some((s) => s == null))

	const { books: watchBooks, extraMultiply, multiplyOwner } = useWatchWalletRiskBooks(
		walletAddr,
		currentSnapshot,
		isLoadingLending,
		openPositions,
	)
	const riskPositions = useMemo(() => {
		if (extraMultiply.length === 0) return openPositions
		const seen = new Set(openPositions.map((position) => position.id))
		return [...openPositions, ...extraMultiply.filter((position) => !seen.has(position.id))]
	}, [openPositions, extraMultiply])
	const riskRows = useMemo(
		() => buildOverviewRiskRows(currentSnapshot, riskPositions, watchBooks, multiplyOwner),
		[currentSnapshot, riskPositions, watchBooks, multiplyOwner],
	)
	const lowestHf = useMemo(() => lowestCurrentHealthFactor(riskRows), [riskRows])
	const currentDebtWithoutHf = riskRows.some(
		(row) => row.kind === 'current_market' && !(row.healthFactor != null && row.healthFactor > 0),
	)
	const suiPriceUsd = useMemo(() => {
		const native = tokenBalances.find((token) => isNativeSuiCoinType(token.coinType))
		const sui = native ?? tokenBalances.find((token) => token.symbol.trim().toUpperCase() === 'SUI')
		const px = sui?.priceUSD ?? sui?.priceUSDC ?? null
		return px != null && Number.isFinite(px) && px > 0 ? px : null
	}, [tokenBalances])
	const attention = useMemo(() => {
		return orderOverviewAttention(
			mergeAttentionItems(
				buildCurrentMarketAttentionItems(riskRows),
				buildLendingAttentionItems([
					{ snap: lendingSnapshot, label: 'AlphaLend', protocol: 'AlphaLend' },
					{ snap: naviSnapshot, label: 'Navi', protocol: 'Navi' },
					{ snap: suilendSnapshot, label: 'Suilend', protocol: 'Suilend' },
					{ snap: scallopSnapshot, label: 'Scallop', protocol: 'Scallop' },
				]),
				buildRangeExceptionItems(openPositions),
			),
		)
	}, [riskRows, openPositions, lendingSnapshot, naviSnapshot, suilendSnapshot, scallopSnapshot, addrEpoch])
	const staleLine = staleAttentionLabel(sources)

	const goLending = () => {
		setActiveTab('lending')
		navigate('/home')
	}

	const walletIsFailed =
		walletBalancesStatus === 'error' || walletBalancesStatus === 'stale'

	if (!isConnected && !manualViewAddress) {
		return (
			<PageShell as="main" className="overview-lab py-10">
				<p className="text-slate-400">
					Connect a wallet or paste a Visiting Address in the header to open Overview.
				</p>
			</PageShell>
		)
	}

	return (
		<div
			className="overview-lab relative isolate"
			data-hide-amounts={hideAmounts ? 'true' : 'false'}
			data-aurora={auroraOn ? 'on' : 'off'}
			data-reduced-motion={
				typeof window !== 'undefined' &&
				window.matchMedia('(prefers-reduced-motion: reduce)').matches
					? 'true'
					: 'false'
			}
		>
			{/* Full-bleed decorative layer; content stays in standard PageShell */}
			<div className="overview-lab__aurora" aria-hidden>
				<div className="overview-lab__aurora-blob overview-lab__aurora-blob--a" />
				<div className="overview-lab__aurora-blob overview-lab__aurora-blob--b" />
				<div className="overview-lab__aurora-blob overview-lab__aurora-blob--c" />
			</div>

			<PageShell as="main" className="space-y-3 py-5 pb-14">
			{lastLoadError || (walletBalancesStatus === 'error' && walletBalancesError) ? (
				<div
					role="alert"
					className="rounded-xl border border-amber-700/40 bg-amber-950/35 px-3 py-2 text-sm text-amber-100"
				>
					Partial load — {lastLoadError ?? walletBalancesError}
				</div>
			) : null}

			<OverviewRiskStrip
				loading={lendingStillLoading}
				rows={riskRows}
				suiPriceUsd={suiPriceUsd}
			/>

			{/* Hero: Net Worth + history chart | KPIs → Value Change → Range */}
			<div className="overview-lab__hero-row grid min-w-0 grid-cols-1 gap-3 lg:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)]">
				<section className="overview-lab__panel overview-lab__panel--hero overview-lab__enter min-w-0 space-y-3 p-4 sm:p-5">
					{/* Row 1: Net Worth + Hide */}
					<div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-2">
						<div className="min-w-0">
							<ChartViewTabs view={chartView} onChange={setChartView} variant="caps" firstLabel="Net Worth" />
							{chartView === 'networth' ? (
								<p className="overview-lab__net overview-lab__money mt-1 text-3xl font-semibold text-white sm:text-[2.65rem]">
									<MetricValueWithPartial
										value={netWorthPending ? '…' : money(kpis.netWorth?.totalNetUSD, hideAmounts)}
										partial={
											coverageIsPartial(kpis.lpValueCoverage) ||
											!!lendingError ||
											walletIsFailed
										}
										coverage={kpis.lpValueCoverage}
										tip="Wallet + LP Value + Net Lending. Unclaimed included in LP Value when complete. Live total — not the latest chart snapshot."
									/>
								</p>
							) : null}
						</div>
						<button
							type="button"
							className="rounded-control h-control-compact shrink-0 border border-slate-600/70 bg-slate-900/40 px-2.5 text-xs font-medium text-slate-300 transition hover:border-slate-500 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500/45"
							aria-pressed={hideAmounts}
							onClick={() => setHideAmounts((v) => !v)}
						>
							{hideAmounts ? 'Show amounts' : 'Hide amounts'}
						</button>
					</div>

					{chartView === 'earnings' ? (
						<EarningsDailyChart
							walletAddr={walletAddr}
							hideAmounts={hideAmounts}
							height={280}
							showTitle={false}
						/>
					) : (
						<>
							{/* Row 2: chart controls — wrap whole groups, no hidden horizontal scroll */}
							<div className="overview-lab__chart-toolbar flex flex-wrap items-center gap-2">
								<div
									className="inline-flex h-control-compact shrink-0 items-center gap-0.5 rounded-control border border-slate-700/50 bg-slate-950/40 p-0.5"
									role="group"
									aria-label="Chart mode"
								>
									{(
										[
											{
												id: 'total' as const,
												label: 'Total',
												tip: 'Single portfolio value series from saved snapshots.',
											},
											{
												id: 'components' as const,
												label: 'Breakdown',
												tip: 'Wallet, LP (incl. Aftermath), and Net Lending as separate series.',
											},
										] as const
									).map((m) => {
										const disabled = m.id === 'components' && !componentsAvailable
										const selected = chartMode === m.id
										return (
											<button
												key={m.id}
												type="button"
												disabled={disabled}
												aria-pressed={selected}
												title={disabled ? 'Breakdown unavailable' : m.tip}
												onClick={() => setChartMode(m.id)}
												className={[
													'inline-flex h-full items-center rounded-[6px] px-2.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500/45',
													selected
														? 'bg-sky-500/25 text-sky-200'
														: 'text-slate-500 hover:text-slate-300',
													disabled ? 'cursor-not-allowed opacity-40' : '',
												].join(' ')}
											>
												{m.label}
											</button>
										)
									})}
								</div>
								<div
									className="inline-flex h-control-compact shrink-0 items-center gap-0.5 rounded-control border border-slate-700/50 bg-slate-950/40 p-0.5"
									role="group"
									aria-label="History range"
								>
									{RANGES.map((r) => (
										<button
											key={r.id}
											type="button"
											onClick={() => setRange(r.id)}
											aria-pressed={range === r.id}
											className={[
												'inline-flex h-full items-center rounded-[6px] px-2.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500/45',
												range === r.id
													? 'bg-sky-500/25 text-sky-200'
													: 'text-slate-500 hover:text-slate-300',
											].join(' ')}
										>
											{r.label}
										</button>
									))}
								</div>
								{/* Reserved Reset slot — same height whether armed or not */}
								<button
									type="button"
									onClick={() => chartRef.current?.resetView()}
									aria-hidden={!viewportModified}
									tabIndex={viewportModified ? 0 : -1}
									disabled={!viewportModified}
									className={[
										'rounded-control h-control-compact shrink-0 border px-2.5 text-xs font-medium transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500/45',
										viewportModified
											? 'border-slate-600/70 bg-slate-900/40 text-slate-200 hover:border-slate-500 hover:text-white'
											: 'pointer-events-none invisible border-transparent',
									].join(' ')}
								>
									Reset View
								</button>
								<PortfolioHistoryMeta
									snapshots={snapshots}
									range={range}
									hideAmounts={hideAmounts}
									className="min-w-0"
								/>
							</div>

							{histLoadError ? (
								<div
									role="alert"
									className="flex flex-wrap items-center gap-2 text-sm text-amber-200"
								>
									<span>History unavailable — {histLoadError}</span>
									<button
										type="button"
										onClick={() => reloadHistory()}
										className="rounded-control h-control-compact border border-amber-600/50 bg-amber-950/40 px-2.5 text-xs font-medium text-amber-100 transition hover:border-amber-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500/45"
									>
										Retry
									</button>
								</div>
							) : null}
							{histLoading && !histLoadedOnce ? (
								<div className="h-[280px] animate-pulse rounded-lg bg-slate-800/35" />
							) : (
								<PortfolioChartLazy
									fallbackHeight={280}
									ref={chartRef}
									snapshots={snapshots}
									range={range}
									hasAnyHistory={allSnapshots.length > 0}
									mode={chartMode}
									viewKey={walletAddr ?? ''}
									componentsAvailable={componentsAvailable}
									hideAmounts={hideAmounts}
									loading={histLoading}
									showMeta={false}
									onViewportModifiedChange={setViewportModified}
								/>
							)}
							{chartMode === 'components' && !componentsAvailable ? (
								<p className="text-xs text-slate-500">
									<Tooltip tip="Need at least two saved snapshots with Wallet, LP, and Net Lending values.">
										<span className="cursor-help underline decoration-dotted underline-offset-2">
											Breakdown unavailable
										</span>
									</Tooltip>
								</p>
							) : null}
							{liveParts?.incomplete ? (
								<p className="text-[11px] text-amber-300/80">
									<Tooltip tip="Some live sources are incomplete. New snapshots may be marked incomplete until loads succeed.">
										<span className="cursor-help underline decoration-dotted underline-offset-2">
											Some data is unavailable
										</span>
									</Tooltip>
								</p>
							) : null}
						</>
					)}
				</section>

				<div className="overview-lab__kpi-col overview-lab__enter overview-lab__enter--2 flex min-w-0 flex-col gap-3">
					{(() => {
							const capitalParts = [
								{ label: 'Wallet', usd: Math.max(0, kpis.capital.walletUSD), color: '#fb923c' },
								{ label: 'LP', usd: Math.max(0, kpis.capital.lpUSD), color: '#38bdf8' },
								{ label: 'Lending', usd: Math.max(0, kpis.capital.lendingUSD), color: '#34d399' },
							]
							const capitalSum = capitalParts.reduce((s, p) => s + p.usd, 0)
							if (!(capitalSum > 0)) return null
							return (
								<div className="overview-lab__panel overview-lab__panel--quiet p-3">
									<Tooltip tip="Current live mix of capital (not the saved chart history).">
										<p className="mb-1 cursor-help text-[10px] font-medium uppercase tracking-wider text-slate-500 underline decoration-dotted underline-offset-2">
											Allocation
										</p>
									</Tooltip>
									<div className="overview-lab__mix" role="img" aria-label="Capital allocation">
										{capitalParts.map((p) => {
											const w = (p.usd / capitalSum) * 100
											if (w <= 0) return null
											return (
												<span
													key={p.label}
													style={{
														width: `${Math.max(w, w > 0 && w < 1 ? 1 : w)}%`,
														background: p.color,
													}}
												/>
											)
										})}
									</div>
									<div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-0.5 text-[10px] text-slate-400">
										{capitalParts.map((p) => (
											<span key={p.label} className="inline-flex items-center gap-1">
												<span
													className="inline-block h-1.5 w-1.5 rounded-full"
													style={{ background: p.color }}
												/>
												{p.label}{' '}
												<span className="overview-lab__money tabular-nums" aria-hidden={hideAmounts}>
													{formatSharePct(p.usd, capitalSum)}
													{hideAmounts ? '' : ` · ${formatUSDAdaptive(p.usd)}`}
												</span>
											</span>
										))}
									</div>
								</div>
							)
						})()}
					<div className="overview-lab__kpi-grid overview-lab__kpi-grid--primary grid min-w-0 grid-cols-3 gap-2 sm:gap-3">
						{(
							[
								{
									label: 'Wallet',
									value: kpis.capital.walletUSD,
									partial: walletIsFailed,
									tip: 'Live wallet token balances (priced).',
								},
								{
									label: 'LP Value',
									value: kpis.lpValueUSD,
									partial: coverageIsPartial(kpis.lpValueCoverage),
									coverage: kpis.lpValueCoverage,
									tip: 'Liquidity + unclaimed when complete.',
								},
								{
									label: 'Net Lending',
									value: lendingNet ?? (isLoadingLending ? null : anyLendingLoaded ? kpis.netLendingUSD : null),
									partial: lendingPartial,
									tip: 'Supplied − borrowed (AlphaLend, Navi, Current).',
								},
							] as const
						).map((card) => {
							const sourceId =
								card.label === 'Wallet' ? 'wallet' : card.label === 'LP Value' ? 'lp' : 'lending'
							const source = sources.find((row) => row.id === sourceId)
							const shown = labelAmountOrStale(card.value, source, money(card.value, hideAmounts))
							const sourceStale = source?.status === 'stale' || source?.status === 'error'
							return (
							<div key={card.label} className="overview-lab__panel overview-lab__panel--quiet p-3">
								<p className="text-[11px] font-medium uppercase tracking-wider text-slate-500">
									{card.label}
								</p>
								<p className="overview-lab__money overview-lab__kpi-value mt-1 text-lg font-semibold text-slate-100 sm:text-xl">
									<MetricValueWithPartial
										value={shown}
										partial={!!card.partial}
										coverage={'coverage' in card ? card.coverage : undefined}
										tip={card.tip}
									/>
								</p>
								<DataFreshnessHint
									updatedAtMs={source?.receivedAtMs}
									stale={sourceStale}
									lastSuccessAtMs={source?.receivedAtMs}
								/>
							</div>
							)
						})}
					</div>

					<ValueChangeCardsRow
						delta24h={delta24h}
						delta7d={delta7d}
						delta30d={delta30d}
						hideAmounts={hideAmounts}
					/>

					<div className="overview-lab__kpi-grid overview-lab__kpi-grid--secondary grid min-w-0 grid-cols-2 gap-3">
						<div className="overview-lab__panel overview-lab__panel--quiet p-3">
							<p className="text-[11px] font-medium uppercase tracking-wider text-slate-500">
								Unclaimed Fees & Rewards
							</p>
							<p className="overview-lab__money overview-lab__kpi-value mt-1 text-xl font-semibold text-slate-100">
								<MetricValueWithPartial
									value={money(claimable.total, hideAmounts)}
									partial={coverageIsPartial(kpis.unclaimedCoverage)}
									coverage={kpis.unclaimedCoverage}
									tip="Everything you can claim now: LP fees and rewards, vault rewards, lending rewards."
								/>
							</p>
							<p className="overview-lab__money mt-0.5 text-[11px] tabular-nums text-slate-500">
								LP {money(claimable.lp, hideAmounts)} · Vault {money(claimable.vault, hideAmounts)} · Lending{' '}
								{money(claimable.lending, hideAmounts)}
							</p>
						</div>
						<div className="overview-lab__panel overview-lab__panel--quiet p-3">
							<p className="text-[11px] font-medium uppercase tracking-wider text-slate-500">
								Active Positions
							</p>
							<div className="mt-1">
								<Tooltip tip="Positions in range of all funded LP positions (empty NFTs not counted).">
									<span className="overview-lab__kpi-value cursor-help text-xl font-semibold text-slate-100">
										{kpis.range.inRange + kpis.range.nearEdge}
										<span className="text-slate-500"> / {kpis.range.active}</span>
									</span>
								</Tooltip>
								<span className="mt-0.5 block text-[11px] text-slate-500">in range</span>
							</div>
						</div>
					</div>

					<div className="overview-lab__attention-panel overview-lab__panel overview-lab__panel--quiet p-3">
						<p className="mb-1.5 text-[11px] font-medium uppercase tracking-wider text-slate-500">
							Attention
						</p>
						{attention.length === 0 && !staleLine ? <p className="text-xs text-slate-500">No issues</p> : null}
						<ul className="space-y-1">
							{attention.map((item) => (
								<li key={item.id} className={`overview-lab__attn-pill overview-lab__attn-pill--${item.severity}`}>
									{item.title}
								</li>
							))}
							{staleLine ? (
								<li className="overview-lab__attn-pill overview-lab__attn-pill--info">{staleLine}</li>
							) : null}
						</ul>
					</div>
				</div>
			</div>

			<OverviewPositions
				rows={lpDisplay}
				filterCounts={filterCounts}
				lpFilter={lpFilter}
				onFilter={setLpFilter}
				hideAmounts={hideAmounts}
				onOpen={(id) => navigate(`/lp/position/${encodeURIComponent(id)}`)}
			/>

			{/* Bottom row: LP by protocol · Token exposure · Lending */}
			<div className="overview-lab__enter overview-lab__enter--3 grid min-w-0 grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
				<section className="overview-lab__panel overview-lab__panel--quiet min-w-0 space-y-2.5 p-4">
					<p className="text-[11px] font-medium uppercase tracking-wider text-slate-500">
						LP &amp; Vaults by Protocol
					</p>
					{protocolAlloc.length === 0 ? (
						<p className="text-xs text-slate-500">No active LP positions.</p>
					) : (
						<ul className="space-y-2">
							{protocolAlloc.map((p) => {
								const pct =
									protocolAllocSum > 0 && p.usd != null
										? (p.usd / protocolAllocSum) * 100
										: null
								return (
									<li key={p.protocol} className="space-y-0.5">
										<div className="flex items-center justify-between gap-2 text-xs">
											<span className="inline-flex items-center gap-1.5 text-slate-300">
												<ProtocolIcon protocol={protocolIconKey(p.protocol)} size={12} />
												{protocolLabel(p.protocol)}
											</span>
											<span className="overview-lab__money tabular-nums text-slate-400">
												{p.partial ? (
													<MetricValueWithPartial
														value={money(p.usd, hideAmounts)}
														partial
													/>
												) : (
													money(p.usd, hideAmounts)
												)}
												{pct != null ? ` · ${pct.toFixed(1)}%` : ''}
											</span>
										</div>
										{protocolAllocSum > 0 && p.usd != null ? (
											<div className="h-1 w-full overflow-hidden rounded-full bg-slate-800/60">
												<div
													className="h-full rounded-full bg-sky-400/60"
													style={{
														width: `${Math.min(100, (p.usd / protocolAllocSum) * 100)}%`,
													}}
												/>
											</div>
										) : null}
									</li>
								)
							})}
						</ul>
					)}
				</section>

				<section className="overview-lab__panel overview-lab__panel--quiet space-y-2.5 p-4">
					<div className="flex items-center justify-between gap-2">
						<p className="text-[11px] font-medium uppercase tracking-wider text-slate-500">
							Token Exposure
						</p>
						<Tooltip tip="Gross priced underlyings (wallet + LP legs + lending supplies). Debt is listed separately and not subtracted twice. Unknown buckets stay visible — percentages are as % of priced gross assets only.">
							<button
								type="button"
								className="text-[10px] text-slate-500 underline-offset-2 hover:text-slate-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500/45"
							>
								Details
							</button>
						</Tooltip>
					</div>
					<p className="text-right text-[10px] text-slate-500">Gross assets · % of priced</p>
					{exposureChart.rows.length === 0 ? (
						<p className="text-xs text-slate-500">No priced underlyings.</p>
					) : (
						<ul className="space-y-2">
							{exposureChart.rows.map((r) => {
								const amount = (
									<span className="overview-lab__money tabular-nums text-slate-400">
										{hideAmounts ? '••••' : formatUSD(r.usd)}
										{exposureSum > 0 ? ` · ${formatSharePct(r.usd, exposureSum)}` : ''}
									</span>
								)
								if (r.parts && r.parts.length > 0) {
									return (
										<li key={r.label} className="text-xs text-slate-300">
											<details>
												<summary className="flex cursor-pointer justify-between gap-2">
													<span>{r.label}</span>
													{amount}
												</summary>
												<ul className="mt-1 space-y-1 pl-3">
													{r.parts.map((part) => (
														<li
															key={part.label}
															className="flex justify-between gap-2 text-[11px] text-slate-400"
														>
															<span>{part.label}</span>
															<span className="overview-lab__money tabular-nums">
																{hideAmounts ? '••••' : formatUSD(part.usd)}
															</span>
														</li>
													))}
												</ul>
											</details>
										</li>
									)
								}
								return (
									<li key={r.label} className="flex justify-between gap-2 text-xs text-slate-300">
										<span>{r.label}</span>
										{amount}
									</li>
								)
							})}
						</ul>
					)}
					{exposureChart.unknownUSD > 0.5 ? (
						<p className="text-[11px] text-amber-300/80">
							Unknown {money(exposureChart.unknownUSD, hideAmounts)}
						</p>
					) : null}
				</section>

				<section className="overview-lab__panel overview-lab__panel--quiet min-w-0 space-y-2.5 p-4">
					<div className="flex items-center justify-between gap-2">
						<p className="text-[11px] font-medium uppercase tracking-wider text-slate-500">Lending</p>
						<button
							type="button"
							className="text-xs font-medium text-sky-400 hover:text-sky-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500/45"
							onClick={goLending}
						>
							View All
						</button>
					</div>
					<dl className="space-y-1.5 text-sm">
						<div className="flex items-baseline justify-between gap-3">
							<dt className="text-[11px] text-slate-500">Supplied</dt>
							<dd className="overview-lab__money tabular-nums text-slate-200">
								{lendingPartial ? (
									<MetricValueWithPartial value={money(lendingSupplied, hideAmounts)} partial />
								) : (
									money(lendingSupplied, hideAmounts)
								)}
							</dd>
						</div>
						<div className="flex items-baseline justify-between gap-3">
							<dt className="text-[11px] text-slate-500">Borrowed</dt>
							<dd className="overview-lab__money tabular-nums text-rose-300/90">
								{money(lendingDebt, hideAmounts)}
							</dd>
						</div>
						<div className="flex items-baseline justify-between gap-3">
							<dt className="text-[11px] text-slate-500">Net</dt>
							<dd className="overview-lab__money tabular-nums text-slate-100">
								{lendingPartial ? (
									<MetricValueWithPartial value={money(lendingNet, hideAmounts)} partial />
								) : (
									money(lendingNet, hideAmounts)
								)}
							</dd>
						</div>
						<div className="flex items-baseline justify-between gap-3">
							<dt className="text-[11px] text-slate-500">Lowest HF</dt>
							<dd className={`tabular-nums ${lowestHf ? healthFactorColorClass(lowestHf.hf, CURRENT_LENDING_HF_THRESHOLDS) : 'text-slate-200'}`}>
								{lowestHf ? (
									<Tooltip tip="Lowest health factor across Current lending positions on every watched wallet. Multiplier vaults are excluded.">
										<span className="cursor-help">
											{formatHealthFactor(lowestHf.hf)}
											<span className="ml-1 text-[11px] font-normal text-slate-400">{lowestHf.label}</span>
										</span>
									</Tooltip>
								) : currentDebtWithoutHf ? (
									<span className="text-slate-500">Unavailable</span>
								) : (
									'—'
								)}
							</dd>
						</div>
					</dl>
				</section>
			</div>


			</PageShell>
		</div>
	)
}
