/**
 * In-memory portfolio history per wallet. The first request reads the whole series from the database;
 * later ones only read the last two hours, so opening the dashboard no longer downloads two months of rows.
 */
import { getSnapshotsForWallet } from './supabaseSnapshots.js'
import type { ClientPortfolioSnapshot } from './supabaseAdmin.js'

const FRESH_MS = 30_000
/** The current 15-min row can still be rewritten: re-read a little past it. */
const OVERLAP_MS = 2 * 3600_000
/** Full reload now and then, so rows pruned in the database disappear here too. */
const FULL_EVERY_MS = 6 * 3600_000

type Entry = { rows: ClientPortfolioSnapshot[]; fullAt: number; checkedAt: number }

export function createSnapshotSeries(
	read: (wallet: string, fromMs: number) => Promise<ClientPortfolioSnapshot[]> = getSnapshotsForWallet,
	clock: () => number = Date.now,
) {
	const entries = new Map<string, Entry>()
	const inflight = new Map<string, Promise<ClientPortfolioSnapshot[]>>()

	async function load(wallet: string): Promise<ClientPortfolioSnapshot[]> {
		const now = clock()
		const cur = entries.get(wallet)
		if (cur && now - cur.checkedAt < FRESH_MS) return cur.rows
		const lastTs = cur?.rows[cur.rows.length - 1]?.ts
		if (cur && lastTs != null && now - cur.fullAt < FULL_EVERY_MS) {
			try {
				const from = lastTs - OVERLAP_MS
				const recent = await read(wallet, from)
				const byId = new Map(cur.rows.map((r) => [r.id, r]))
				for (const r of recent) byId.set(r.id, r)
				const rows = [...byId.values()].sort((a, b) => a.ts - b.ts)
				entries.set(wallet, { rows, fullAt: cur.fullAt, checkedAt: now })
				return rows
			} catch (e) {
				// The database is briefly away: the series in memory is at most a few points behind.
				console.warn('[snapshots] refresh failed, serving memory:', e instanceof Error ? e.message : e)
				return cur.rows
			}
		}
		const rows = (await read(wallet, 0)).sort((a, b) => a.ts - b.ts)
		entries.set(wallet, { rows, fullAt: now, checkedAt: now })
		return rows
	}

	return {
		get(walletRaw: string): Promise<ClientPortfolioSnapshot[]> {
			const wallet = walletRaw.toLowerCase()
			let p = inflight.get(wallet)
			if (!p) {
				p = load(wallet).finally(() => inflight.delete(wallet))
				inflight.set(wallet, p)
			}
			return p
		},
		/** A client uploaded points: look again on the next request. */
		touch(walletRaw: string): void {
			const e = entries.get(walletRaw.toLowerCase())
			if (e) e.checkedAt = 0
		},
	}
}

export const snapshotSeries = createSnapshotSeries()
