import { useState, type ReactNode } from 'react'
import type { OpenPosition } from '@/types'
import { AppCard } from '@/components/ui/AppCard'
import { ProtocolIcon } from '@/components/ui/ProtocolIcon'
import { TokenIconOkx } from '@/components/positions/TokenIconOkx'
import { CopyPoolAddressButton } from '@/components/ui/CopyPoolAddressButton'
import { Metric } from '@/components/positions/CurrentMultiplyDetailSection'
import { formatDashboardTokenQty, formatUSD, formatUSDAdaptive, shortAddress } from '@/utils/formatting'
import { SUISCAN_OBJECT } from '@/utils/constants'
import { positionValueUsd } from '@/utils/positionDerivedMetrics'
import { ClaimSheet } from '@/mobile/ui/ClaimSheet'
import { useWalletAuth } from '@/hooks/useWalletAuth'

const pct = (n: number | null | undefined, digits = 2) => (n == null || !Number.isFinite(n) ? '—' : `${n.toFixed(digits)}%`)
const usd = (n: number | null | undefined) => (n == null || !Number.isFinite(n) ? '—' : formatUSD(n))
/** Vault-wide sums: cents say nothing there. */
const big = (n: number | null | undefined) => (n == null || !Number.isFinite(n) ? '—' : formatUSDAdaptive(n))

function Line({ k, v, strong }: { k: ReactNode; v: ReactNode; strong?: boolean }) {
	return (
		<div className={`flex justify-between gap-3 ${strong ? 'border-t border-slate-800 pt-2' : ''}`}>
			<span className={strong ? 'text-slate-300' : 'text-slate-400'}>{k}</span>
			<span className="text-right font-mono tabular-nums text-slate-100">{v}</span>
		</div>
	)
}

/** Page of one Current Earn deposit (desktop and phone). */
export function CurrentEarnDetailSection({ position, onRefresh }: { position: OpenPosition; onRefresh?: () => void }) {
	const { address: viewAddress } = useWalletAuth()
	const [claimOpen, setClaimOpen] = useState(false)
	const e = position.currentEarn
	if (!e) return null
	const canClaim = !!viewAddress && (e.claimableRewards ?? []).some((r) => (r.amount ?? 0) > 0)
	const coins = (n: number | null) => (n == null ? '—' : `${formatDashboardTokenQty(e.symbol, n)} ${e.symbol}`)
	const value = positionValueUsd(position)
	const aprKnown = e.baseAprPct != null
	const totalApr = aprKnown ? e.baseAprPct! + (e.rewardAprPct ?? 0) : null
	const deposit = position.currentValueUSD
	const perYear = totalApr != null && Number.isFinite(deposit) ? (deposit * totalApr) / 100 : null
	const share = position.cetusVault?.sharePct

	return (
		<div className="space-y-6">
			<div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
				<div className="flex min-w-0 items-start gap-3">
					<TokenIconOkx coinType={position.tokenAAddress} symbol={position.tokenA} title={position.tokenA} chainIconUrl={position.tokenAIconUrl} />
					<div className="min-w-0">
						<div className="flex flex-wrap items-center gap-x-2 gap-y-1">
							<span className="text-xl font-semibold tracking-tight text-slate-100">{e.name}</span>
							<span className="rounded-full bg-slate-800/95 px-2 py-0.5 text-xs font-medium text-slate-200">Current Earn</span>
						</div>
						<div className="mt-1.5 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs text-slate-400">
							<ProtocolIcon protocol="current" size={16} />
							<span>Current</span>
							<span className="text-slate-600" aria-hidden>
								·
							</span>
							<span className="font-mono text-[11px]" title={e.obligationId}>
								{shortAddress(e.obligationId, 6, 4)}
							</span>
							<CopyPoolAddressButton address={e.obligationId} />
							<a href={SUISCAN_OBJECT(e.obligationId)} target="_blank" rel="noreferrer noopener" className="text-sky-400 hover:underline">
								Explorer
							</a>
						</div>
					</div>
				</div>
				<div className="flex flex-wrap gap-2">
					<a
						href={e.appUrl}
						target="_blank"
						rel="noreferrer noopener"
						className="rounded-lg bg-slate-800 px-3 py-1.5 text-sm text-sky-300 ring-1 ring-slate-600/80 hover:bg-slate-700"
					>
						View on Current
					</a>
					{onRefresh ? (
						<button
							type="button"
							onClick={onRefresh}
							className="rounded-lg bg-slate-800 px-3 py-1.5 text-sm text-slate-200 ring-1 ring-slate-600/80 hover:bg-slate-700"
						>
							Refresh
						</button>
					) : null}
				</div>
			</div>

			<div className="grid grid-cols-2 gap-4 lg:grid-cols-5">
				<AppCard className="p-4">
					<Metric label="Value" tip="Deposit with the interest accrued so far, plus claimable rewards, at spot." value={usd(value)} />
				</AppCard>
				<AppCard className="p-4">
					<Metric
						label="Earned interest"
						tip="Deposit now minus what was put in (deposits − withdrawals, from chain events). Rewards are separate."
						value={usd(e.earnedUsd)}
						valueClassName={e.earnedUsd != null && e.earnedUsd > 0 ? 'text-emerald-400' : 'text-app-fg'}
					/>
				</AppCard>
				<AppCard className="p-4">
					<Metric
						label="Claimable rewards"
						tip="Incentive rewards waiting on this deposit, at spot."
						value={usd(e.claimableRewardsUsd)}
						action={
							canClaim ? (
								<button
									type="button"
									className="-my-1.5 h-8 rounded-lg bg-sky-500 px-3 text-xs font-medium text-slate-950 hover:bg-sky-400"
									onClick={() => setClaimOpen(true)}
								>
									Claim
								</button>
							) : null
						}
					/>
				</AppCard>
				<AppCard className="p-4">
					<Metric label="Claimed rewards" tip="Rewards already paid to the wallet, each priced at its claim." value={usd(e.claimedRewardsUsd)} />
				</AppCard>
				<AppCard className="col-span-2 p-4 lg:col-span-1">
					<Metric
						label="APR"
						tip="Interest plus incentives at current rates. Both are variable."
						value={totalApr != null ? `${pct(totalApr)}${e.rewardAprPct == null ? '*' : ''}` : '—'}
						valueClassName={totalApr != null && totalApr > 0 ? 'text-emerald-400' : 'text-app-fg'}
					/>
				</AppCard>
			</div>

			<div className="grid gap-6 lg:grid-cols-2">
				<AppCard className="flex flex-col gap-4 p-4">
					<h3 className="text-sm font-medium text-slate-200">Position</h3>
					<div className="space-y-2 text-sm">
						<Line k="Deposited" v={coins(e.netDeposited)} />
						<Line k="Interest" v={coins(e.earnedAmount)} />
						<Line k="Now" v={coins(e.amount)} strong />
						<Line k="Opened" v={e.openedAtMs != null ? new Date(e.openedAtMs).toLocaleString() : '—'} />
					</div>
				</AppCard>

				<AppCard className="flex flex-col gap-4 p-4">
					<h3 className="text-sm font-medium text-slate-200">Yield breakdown</h3>
					<div className="space-y-2 text-sm">
						<Line k="Interest" v={pct(e.baseAprPct)} />
						{e.rewardAprPct == null ? (
							<Line k="Rewards" v="not read" />
						) : (
							<Line
								k={`Rewards${e.rewardAprParts.length ? ` (${e.rewardAprParts.map((r) => r.symbol).join(', ')})` : ''}`}
								v={pct(e.rewardAprPct)}
							/>
						)}
						<Line k="Total" v={pct(totalApr)} strong />
						<Line k="Est. per day" v={usd(perYear != null ? perYear / 365 : null)} />
						<Line k="Est. per month" v={usd(perYear != null ? perYear / 12 : null)} />
						<Line k="Est. per year" v={usd(perYear)} />
					</div>
				</AppCard>

				<AppCard className="flex flex-col gap-4 p-4">
					<h3 className="text-sm font-medium text-slate-200">Vault</h3>
					<div className="space-y-2 text-sm">
						<Line k="Size" v={big(e.vaultTvlUsd)} />
						<Line k="Your share" v={share != null ? pct(share, share < 1 ? 3 : 2) : '—'} />
						<Line k="Available to withdraw now" v={big(e.vaultAvailableUsd)} />
						<Line k="Stated withdrawal time" v={e.withdrawalDays != null ? `up to ${e.withdrawalDays} days` : '—'} />
					</div>
					<p className="text-xs text-slate-500">
						The available amount is shared by all depositors. The rest is lent out and comes back as the manager returns it.
					</p>
				</AppCard>

				<AppCard className="flex flex-col gap-4 p-4">
					<h3 className="text-sm font-medium text-slate-200">Rewards to claim</h3>
					{e.claimableRewards == null ? (
						<p className="text-sm text-app-fg-muted">Rewards could not be read.</p>
					) : e.claimableRewards.length === 0 ? (
						<p className="text-sm text-app-fg-muted">Nothing to claim right now.</p>
					) : (
						<div className="space-y-2 text-sm">
							{e.claimableRewards.map((r) => (
								<Line
									key={r.coinType}
									k={r.amount != null ? `${formatDashboardTokenQty(r.symbol, r.amount)} ${r.symbol}` : r.symbol}
									v={usd(r.amountUsd)}
								/>
							))}
						</div>
					)}
				</AppCard>
			</div>

			{viewAddress ? (
				<ClaimSheet
					open={claimOpen}
					onClose={() => setClaimOpen(false)}
					protocol="Current"
					owner={viewAddress}
					vault={{ name: e.name, obligationId: e.obligationId, marketType: e.marketType }}
					onClaimed={onRefresh}
				/>
			) : null}
		</div>
	)
}
