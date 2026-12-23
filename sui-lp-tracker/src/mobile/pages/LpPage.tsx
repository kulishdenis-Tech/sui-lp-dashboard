import { useMemo, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { usePositions } from '@/hooks/usePositions'
import { useAppStore } from '@/store/appStore'
import { useWalletAuth } from '@/hooks/useWalletAuth'
import type { OpenPosition } from '@/types'
import { ProtocolIcon } from '@/components/ui/ProtocolIcon'
import { Spinner } from '@/components/ui/Spinner'
import { ClosedList } from '@/mobile/ui/ClosedList'
import { useClosedPositionsLoader, useLpLiveEnrichment } from '@/components/positions/useLpModuleData'
import { isCetusVaultPosition } from '@/utils/cetusVault'
import { positionIconKey, vaultAprPct } from '@/utils/currentEarnVault'
import { formatUSDAdaptive } from '@/utils/formatting'
import { earningsAnnualizedAprPct, positionValueUsd, unclaimedIncomeUsdOrNull } from '@/utils/positionDerivedMetrics'
import { isLpPositionHistoryEnriched, lpProtocolUsesOnChainHistory } from '@/utils/lpPositionHistoryUi'
import { CascadeManageMenu } from '@/pages/autopilot/CascadeManageMenu'
import { groupRememberedCascades } from '@/pages/autopilot/groupRememberedCascades'
import { classifyLpBand } from '@/pages/overviewLab/overviewMetrics'
import { ScanNotice } from '@/components/positions/ScanNotice'
import { isCompensationCertificate } from '@/utils/lpLifecycle'
import { describeUnsupportedType, isNonClmmInventoryPosition } from '@/utils/unsupportedLp'

type View = 'open' | 'vaults' | 'closed'

const BAND: Record<string, { text: string; cls: string }> = {
	in: { text: 'In', cls: 'bg-emerald-500/15 text-emerald-300' },
	near: { text: 'Near', cls: 'bg-amber-500/15 text-amber-300' },
	above: { text: 'Above', cls: 'bg-sky-500/15 text-sky-300' },
	below: { text: 'Below', cls: 'bg-violet-500/15 text-violet-300' },
	empty: { text: 'Empty', cls: 'bg-slate-700/50 text-slate-400' },
	unknown: { text: '—', cls: 'bg-slate-700/50 text-slate-400' },
}

const card = 'rounded-2xl border border-slate-800 bg-slate-900/60'

function PositionRow({ p, onOpen }: { p: OpenPosition; onOpen: () => void }) {
	const positionEvents = useAppStore((s) => s.positionEvents)
	// Realized APR (same as desktop table and detail page), not the pool-level estimate.
	const vault = isCetusVaultPosition(p)
	const apr = vault
		? vaultAprPct(p)
		: lpProtocolUsesOnChainHistory(p.protocol) && isLpPositionHistoryEnriched(p, positionEvents)
			? earningsAnnualizedAprPct(p)
			: null
	// A vault has no price range of its own: say what it is instead of an empty badge.
	const band = vault
		? { text: p.cetusVault?.feeLabel ?? 'Vault', cls: BAND.unknown.cls }
		: (BAND[classifyLpBand(p)] ?? BAND.unknown)
	const unclaimed = (p.unclaimedFeeUSD || 0) + (p.unclaimedRewardUSD || 0)
	const unclaimedKnown = unclaimedIncomeUsdOrNull(p) != null || unclaimed > 0
	// No cost basis (Multiply vaults): there is no PnL to show, not a "+0.0%".
	const pnl = p.depositedUSD > 0 ? p.pnlPct : Number.NaN
	return (
		<button
			type="button"
			onClick={onOpen}
			className="grid w-full grid-cols-[1fr_auto] items-center gap-x-3 gap-y-1 px-3 py-2.5 text-left active:bg-slate-800/70"
		>
			<span className="flex min-w-0 items-center gap-2">
				<ProtocolIcon protocol={positionIconKey(p)} size={18} />
				<span className="truncate text-sm font-medium text-slate-100">{p.pair}</span>
				<span className={`shrink-0 rounded-full px-2 py-0.5 text-xs font-medium ${band.cls}`}>
					{band.text}
				</span>
			</span>
			<span className="text-right text-base font-semibold tabular-nums text-slate-100">
				{formatUSDAdaptive(positionValueUsd(p))}
			</span>
			<span className="flex items-center gap-3 text-xs tabular-nums text-slate-400">
				<span>
					Unclaimed <span className="text-emerald-300">{unclaimedKnown ? formatUSDAdaptive(unclaimed) : '—'}</span>
				</span>
				{apr != null && Number.isFinite(apr) && apr > 0 ? <span>APR {apr.toFixed(0)}%</span> : null}
			</span>
			<span
				className={`text-right text-xs tabular-nums ${
					Number.isFinite(pnl) ? (pnl >= 0 ? 'text-emerald-300' : 'text-red-300') : 'text-slate-500'
				}`}
			>
				{Number.isFinite(pnl) ? `${pnl >= 0 ? '+' : ''}${pnl.toFixed(1)}%` : ''}
			</span>
		</button>
	)
}

function Chip({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) {
	return (
		<button
			type="button"
			onClick={onClick}
			className={`inline-flex shrink-0 items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs ${
				active
					? 'border-sky-500 bg-sky-500/20 text-sky-200'
					: 'border-slate-700 text-slate-400 active:bg-slate-800'
			}`}
		>
			{children}
		</button>
	)
}

/** Мобільна LP-сторінка: рядки замість таблиці, дрібних підписів немає. */
export function LpPage() {
	const navigate = useNavigate()
	const { address } = useWalletAuth()
	const { open, closed, isLoading, isLoadingClosed, error } = usePositions()
	const filter = useAppStore((s) => s.protocolFilter)
	const setFilter = useAppStore((s) => s.setProtocolFilter)
	// Back from a position returns to the list it was opened from.
	const { state } = useLocation()
	const [view, setView] = useState<View>(() => {
		const from = (state as { lpView?: View } | null)?.lpView
		return from === 'vaults' || from === 'closed' ? from : 'open'
	})
	const [showEmpty, setShowEmpty] = useState(false)
	const [showUntracked, setShowUntracked] = useState(false)

	const openDigestByPosId = useLpLiveEnrichment(address, open, isLoading)
	useClosedPositionsLoader(view === 'closed', address, closed, isLoadingClosed)

	const vaults = useMemo(() => open.filter((p) => isCetusVaultPosition(p)), [open])
	const aftermath = useMemo(() => open.filter((p) => p.protocol === 'aftermath'), [open])
	const inventory = useMemo(
		() =>
			open.filter(
				(p) =>
					p.protocol === 'unsupported' ||
					p.protocol === 'staking' ||
					p.status === 'unsupported',
			),
		[open],
	)
	const clmm = useMemo(
		() =>
			open.filter(
				(p) =>
					p.protocol !== 'aftermath' &&
					!isCetusVaultPosition(p) &&
					p.protocol !== 'unsupported' &&
					p.protocol !== 'staking' &&
					p.status !== 'unsupported',
			),
		[open],
	)
	const lpInventoryIncomplete = useAppStore((s) => s.lpInventoryIncomplete)
	const lpInventoryIncompleteReason = useAppStore((s) => s.lpInventoryIncompleteReason)
	const protocols = useMemo(() => {
		const set = new Set<string>()
		// Inventory stubs have their own block below; "unsupported" is not a protocol to filter by.
		for (const p of open) if (!isNonClmmInventoryPosition(p)) set.add(p.protocol)
		return [...set].sort()
	}, [open])

	const filtered = useMemo(
		() => clmm.filter((p) => filter === 'all' || p.protocol === filter),
		[clmm, filter],
	)
	const active = useMemo(
		() =>
			filtered
				.filter((p) => classifyLpBand(p) !== 'empty')
				.sort((a, b) => positionValueUsd(b) - positionValueUsd(a)),
		[filtered],
	)
	const groups = useMemo(() => groupRememberedCascades(active, openDigestByPosId), [active, openDigestByPosId])
	const empty = useMemo(
		() => filtered.filter((p) => classifyLpBand(p) === 'empty' && !isCompensationCertificate(p)),
		[filtered],
	)

	const total = active.reduce((s, p) => s + positionValueUsd(p), 0)
	const unclaimed = active.reduce((s, p) => s + (p.unclaimedFeeUSD || 0) + (p.unclaimedRewardUSD || 0), 0)
	// Near edge = ще в діапазоні, тому рахується як in range.
	const inRange = active.filter((p) => {
		const b = classifyLpBand(p)
		return b === 'in' || b === 'near'
	}).length

	const unsupportedGroups = useMemo(() => {
		const m = new Map<string, number>()
		for (const p of inventory.filter((x) => x.protocol === 'unsupported')) {
			const label = p.unsupportedType ?? 'Unknown'
			m.set(label, (m.get(label) ?? 0) + 1)
		}
		return [...m.entries()].map(([typeLabel, count]) => ({ typeLabel, count }))
	}, [inventory])
	const stakingRows = useMemo(
		() => inventory.filter((p) => p.protocol === 'staking'),
		[inventory],
	)

	if (isLoading && open.length === 0) {
		return (
			<div className="flex justify-center py-16">
				<Spinner className="h-6 w-6" />
			</div>
		)
	}

	return (
		<main className="space-y-3 px-4 pb-6 pt-4">
			{error ? <p className="text-sm text-red-400">{error}</p> : null}
			<ScanNotice incomplete={lpInventoryIncomplete} reason={lpInventoryIncompleteReason} />

			<div className="grid grid-cols-3 gap-2">
				{[
					['LP Value', formatUSDAdaptive(total)],
					['Unclaimed', formatUSDAdaptive(unclaimed)],
					['In range', `${inRange}/${active.length}`],
				].map(([k, v]) => (
					<div key={k} className={`${card} px-3 py-2`}>
						<p className="text-xs text-slate-400">{k}</p>
						<p className="text-base font-semibold tabular-nums text-slate-100">{v}</p>
					</div>
				))}
			</div>
			<p className="text-xs leading-snug text-slate-500" role="note">
				LP Value excludes vaults — counted on the Vaults tab (Overview LP value may be higher).
			</p>

			<div className="flex gap-2 overflow-x-auto pb-1 [scrollbar-width:none]">
				<Chip active={view === 'open'} onClick={() => setView('open')}>
					Positions {active.length + aftermath.length}
				</Chip>
				<Chip active={view === 'vaults'} onClick={() => setView('vaults')}>
					Vaults {vaults.length}
				</Chip>
				<Chip active={view === 'closed'} onClick={() => setView('closed')}>
					Closed{closed.length ? ` ${closed.length}` : ''}
				</Chip>
			</div>

			{view !== 'vaults' && protocols.length > 1 ? (
				<div className="flex gap-2 overflow-x-auto pb-1 [scrollbar-width:none]">
					<Chip active={filter === 'all'} onClick={() => setFilter('all')}>
						All
					</Chip>
					{protocols.map((pr) => (
						<Chip key={pr} active={filter === pr} onClick={() => setFilter(pr)}>
							<ProtocolIcon protocol={pr as OpenPosition['protocol']} size={14} />
							{pr}
						</Chip>
					))}
				</div>
			) : null}

			{view === 'open' ? (
				<>
					{active.length === 0 && empty.length === 0 ? (
						<p className="px-1 text-sm text-slate-500">No open LP positions.</p>
					) : (
						<div className={`${card} divide-y divide-slate-800 overflow-hidden`}>
							{groups.map((g) =>
								g.kind === 'single' ? (
									<PositionRow key={g.id} p={g.members[0]} onOpen={() => navigate(`/lp/position/${g.members[0].id}`)} />
								) : (
									<div key={g.id} className="bg-slate-900/40">
										<div className="flex items-center justify-between gap-2 px-3 py-2">
											<span className="min-w-0 truncate text-sm text-slate-200">
												{g.members[0].tokenA}/{g.members[0].tokenB}
												<span className="ml-2 text-xs text-slate-400">Cascade · {g.members.length} LP</span>
											</span>
											<CascadeManageMenu
												members={g.members}
												record={g.record}
												membershipTrusted={g.membershipTrusted}
												suggestedMembers={g.suggestedMembers}
											/>
										</div>
										{g.members.map((m) => (
											<PositionRow key={m.id} p={m} onOpen={() => navigate(`/lp/position/${m.id}`)} />
										))}
									</div>
								),
							)}
							{empty.length > 0 ? (
								<>
									<button
										type="button"
										onClick={() => setShowEmpty((v) => !v)}
										className="flex w-full items-center justify-between px-3 py-2.5 text-sm text-slate-400 active:bg-slate-800/70"
									>
										<span>Empty · {empty.length}</span>
										<span aria-hidden>{showEmpty ? '▴' : '▾'}</span>
									</button>
									{showEmpty
										? empty.map((p) => (
												<PositionRow
													key={p.id}
													p={p}
													onOpen={() => navigate(`/lp/position/${p.id}`)}
												/>
											))
										: null}
								</>
							) : null}
						</div>
					)}
					{filter === 'all' && unsupportedGroups.length > 0 ? (
						<div className={`${card} space-y-1 px-3 py-2 text-sm text-slate-300`}>
							<div className="flex items-center justify-between">
								<p className="text-xs uppercase tracking-wider text-slate-500">Not tracked yet</p>
								<button
									type="button"
									onClick={() => setShowUntracked((v) => !v)}
									aria-expanded={showUntracked}
									className="rounded border border-slate-700 px-2 py-0.5 text-xs text-slate-400"
								>
									{showUntracked ? 'Collapse' : 'Expand'}
								</button>
							</div>
							{showUntracked
								? unsupportedGroups.map((g) => (
										<p key={g.typeLabel}>
											{g.count}× {g.typeLabel} — {describeUnsupportedType(g.typeLabel)}
										</p>
									))
								: null}
						</div>
					) : null}
					{filter === 'all' && stakingRows.length > 0 ? (
						<div className={`${card} space-y-1 px-3 py-2 text-sm text-slate-300`}>
							<p className="text-xs uppercase tracking-wider text-slate-500">Staking</p>
							{stakingRows.map((p) => (
								<p key={p.id}>{p.pair}</p>
							))}
							<p className="text-xs text-slate-500">Not included in Net Worth.</p>
						</div>
					) : null}
					{aftermath.length > 0 && (filter === 'all' || filter === 'aftermath') ? (
						<div className={`${card} divide-y divide-slate-800/70 overflow-hidden`}>
							{aftermath.map((p) => (
								<PositionRow key={p.id} p={p} onOpen={() => navigate(`/lp/position/${p.id}`)} />
							))}
						</div>
					) : null}
				</>
			) : view === 'vaults' ? (
				vaults.length === 0 ? (
					<p className="px-1 text-sm text-slate-500">No vault positions for this address.</p>
				) : (
					<div className={`${card} divide-y divide-slate-800/70 overflow-hidden`}>
						{vaults.map((p) => (
							<PositionRow key={p.id} p={p} onOpen={() => navigate(`/lp/position/${p.id}`)} />
						))}
					</div>
				)
			) : isLoadingClosed ? (
				<div className="flex items-center gap-2 text-sm text-slate-400">
					<Spinner className="h-4 w-4" /> Loading closed positions…
				</div>
			) : closed.length === 0 ? (
				<p className="px-1 text-sm text-slate-500">No closed positions found.</p>
			) : (
				<ClosedList allClosed={closed} protocolFilter={filter} />
			)}
		</main>
	)
}
