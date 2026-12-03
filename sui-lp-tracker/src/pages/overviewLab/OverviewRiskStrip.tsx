import {
	riskRowFigures,
	type OverviewRiskRow,
} from '@/pages/overviewLab/overviewRisk'

/** Isolated Current markets with debt, then each Multiplier vault. */
export function OverviewRiskStrip({
	rows,
	suiPriceUsd,
	loading = false,
}: {
	rows: readonly OverviewRiskRow[]
	suiPriceUsd: number | null
	/** Lending still loading: do not claim there are no positions. */
	loading?: boolean
}) {
	return (
		<section aria-label="Lending risk" className="overview-lab__panel overview-lab__panel--quiet px-3 py-2.5">
			<p className="mb-1.5 text-[11px] font-medium uppercase tracking-wider text-slate-500">Risk</p>
			{rows.length === 0 ? (
				<p className="text-xs text-slate-500">{loading ? 'Loading lending positions…' : 'No open lending positions.'}</p>
			) : (
				<div className="overview-lab__risk-scroll">
					<table className="overview-lab__risk-table">
						<thead>
							<tr>
								<th>Wallet</th>
								<th>Protocol</th>
								<th>Position</th>
								<th className="num">HF</th>
								<th className="num">SUI liq</th>
								<th className="num" title="SUI drop to liquidation">
									SUI drop to liq
								</th>
								<th>Status</th>
							</tr>
						</thead>
						<tbody>
							{rows.map((row) => {
								const figures = riskRowFigures(row, suiPriceUsd)
								const hfTitle = row.stableLoop
									? 'USDSUI/USDC rate. Warning below 0.97, P0 below 0.93. Not a health factor.'
									: row.verified
										? undefined
										: 'Spot estimate: liquidation LTV ÷ current LTV. Not a protocol health factor.'
								return (
									<tr key={row.id} className={`overview-lab__risk-row overview-lab__risk-row--${figures.tone}`}>
										<td title={row.walletLabel}>{row.walletLabel}</td>
										<td>{row.protocolLabel}</td>
										<td title={row.positionLabel}>{row.positionLabel}</td>
										<td className={`num tabular-nums font-semibold ${figures.primaryClass}`} title={hfTitle}>
											{figures.primaryText}
										</td>
										<td className={`num tabular-nums ${figures.statusClass}`}>{figures.suiLiqText}</td>
										<td className={`num tabular-nums ${figures.statusClass}`}>{figures.toLiqText}</td>
										<td className={figures.statusClass}>{figures.status}</td>
									</tr>
								)
							})}
						</tbody>
					</table>
				</div>
			)}
		</section>
	)
}
