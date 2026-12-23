import type { PortfolioSnapshot } from '@/services/portfolioSnapshotIdb'
import { unpackSnapshots } from '@/utils/snapshotCodec'

/** Portfolio history from the server; `since` (ms) returns only newer points. Null: none / unreachable. */
export async function fetchPackedSnapshots(wallet: string, since?: number): Promise<PortfolioSnapshot[] | null> {
	try {
		const params = new URLSearchParams({ wallet, format: 'packed' })
		if (since != null && since > 0) params.set('since', String(Math.floor(since)))
		const res = await fetch(`/api/snapshots?${params.toString()}`, { headers: { Accept: 'application/json' } })
		if (!res.ok) return null
		return unpackSnapshots(await res.json())
	} catch {
		return null
	}
}

/**
 * Upload client-built snapshot(s) to Supabase (watchlist wallets only).
 * Returns false on 403 / network / not configured — caller should ignore.
 */
export async function uploadSnapshotsToServer(
	snaps: PortfolioSnapshot | PortfolioSnapshot[],
): Promise<boolean> {
	const list = Array.isArray(snaps) ? snaps : [snaps]
	if (list.length === 0) return false
	try {
		const res = await fetch('/api/snapshots', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
			body: JSON.stringify({ snapshots: list }),
		})
		return res.ok
	} catch {
		return false
	}
}
