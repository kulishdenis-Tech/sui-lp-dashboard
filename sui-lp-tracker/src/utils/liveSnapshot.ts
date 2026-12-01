import type { PortfolioSnapshot } from '@/services/portfolioSnapshotIdb'
import { isChartableSnapshot } from '@/utils/snapshotCompleteness'

/**
 * Append the current live portfolio value as the newest point, so 24h / 7d / 30d
 * deltas are computed against "now" and not against the last saved hourly snapshot
 * (which may be stale right after the app is reopened). Incomplete / missing live
 * data is ignored — the stored series is returned unchanged.
 */
export function withLiveEndpoint(
	snapshots: PortfolioSnapshot[],
	live: PortfolioSnapshot | null,
	nowMs = Date.now(),
): PortfolioSnapshot[] {
	if (!live || live.incomplete === true || !isChartableSnapshot(live)) return snapshots
	if (!(live.totalUSD > 0) || !Number.isFinite(live.totalUSD)) return snapshots
	const point: PortfolioSnapshot = { ...live, ts: nowMs }
	return [...snapshots.filter((s) => s.id !== live.id && s.ts < nowMs), point]
}
