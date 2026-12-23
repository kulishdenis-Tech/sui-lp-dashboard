/**
 * Portfolio history from the server, kept in memory and in IndexedDB. A repeat open paints the saved
 * series at once and only asks for the points added since.
 */
import type { PortfolioSnapshot } from '@/services/portfolioSnapshotIdb'
import { fetchPackedSnapshots } from '@/services/serverSnapshotsApi'
import { loadHistoryCache, saveHistoryCache } from '@/store/portfolioStateCache'
import { mergeSnapshotsByBucket } from '@/utils/portfolioSnapshotSanitize'
import { packSnapshots, SNAPSHOT_FULL_DETAIL_MS, unpackSnapshots } from '@/utils/snapshotCodec'

/** The server may still rewrite its latest bucket. */
const OVERLAP_MS = 2 * 3600_000
/** Whole series again once a day: old days get thinned, removed points disappear. */
const FULL_EVERY_MS = 24 * 3600_000
/** Remounts and focus events within this window reuse the answer. */
const FRESH_MS = 20_000

type Series = { rows: PortfolioSnapshot[]; fullAt: number; checkedAt: number }

const memory = new Map<string, Series>()

export function peekSnapshotHistory(wallet: string): PortfolioSnapshot[] | null {
	return memory.get(wallet.toLowerCase())?.rows ?? null
}

async function restore(wallet: string): Promise<Series | null> {
	const saved = await loadHistoryCache(wallet)
	const rows = saved ? unpackSnapshots(saved.packed) : null
	return rows && rows.length > 0 ? { rows, fullAt: saved!.fullAt, checkedAt: 0 } : null
}

/**
 * Up-to-date series, or null when the server has none for this wallet (not monitored / unreachable).
 * `onSaved` gets the saved series before the network answers.
 */
export async function loadSnapshotHistory(
	walletRaw: string,
	onSaved?: (rows: PortfolioSnapshot[]) => void,
	now = Date.now(),
): Promise<PortfolioSnapshot[] | null> {
	const wallet = walletRaw.toLowerCase()
	let cur = memory.get(wallet) ?? null
	if (!cur) {
		cur = await restore(wallet)
		if (cur) {
			memory.set(wallet, cur)
			onSaved?.(cur.rows)
		}
	}
	if (cur && now - cur.checkedAt < FRESH_MS) return cur.rows
	const lastTs = cur?.rows[cur.rows.length - 1]?.ts ?? 0
	const partial = cur != null && now - cur.fullAt < FULL_EVERY_MS && now - lastTs < SNAPSHOT_FULL_DETAIL_MS
	const since = lastTs - OVERLAP_MS
	const got = await fetchPackedSnapshots(wallet, partial ? since : undefined)
	if (!got) return cur?.rows ?? null
	const next: Series = partial
		// The answer replaces the overlap: a point the server has dropped as bad since then goes away too.
		? { rows: mergeSnapshotsByBucket(cur!.rows.filter((r) => r.ts < since), got), fullAt: cur!.fullAt, checkedAt: now }
		: { rows: got, fullAt: now, checkedAt: now }
	memory.set(wallet, next)
	void saveHistoryCache(wallet, { packed: packSnapshots(wallet, next.rows), fullAt: next.fullAt })
	return next.rows
}

/** Test helper. */
export function _resetSnapshotHistoryForTests(): void {
	memory.clear()
}
