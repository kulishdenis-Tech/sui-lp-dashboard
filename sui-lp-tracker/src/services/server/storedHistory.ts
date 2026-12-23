/**
 * Adds LP history (deposits, claims, PnL) to a worker load, from the events the 15-min history sync
 * already stored. No chain scan: the dashboard gets complete rows from one request.
 */
import { enrichBluefinOpenPositionWithEvents } from '@/services/enrichment'
import { LP_PARSED_EVENT_PROTOCOLS } from '@/services/lpHistoryDelta'
import type { OpenPosition, PositionEvent } from '@/types'

type StoredRow = { positionId: string; events: readonly unknown[]; scanPartial: boolean }

/** The sync writes every 15 min; a wallet's rows are ~50 kB, so do not re-read them on every cycle. */
const TTL_MS = 10 * 60_000
const RETRY_MS = 2 * 60_000

export function createStoredHistory(read: (wallet: string) => Promise<StoredRow[]>, clock: () => number = Date.now) {
	const cache = new Map<string, { at: number; rows: Map<string, StoredRow> }>()

	async function rowsFor(wallet: string, ids: readonly string[]): Promise<Map<string, StoredRow>> {
		const hit = cache.get(wallet)
		const age = hit ? clock() - hit.at : Infinity
		const missing = hit ? ids.some((id) => !hit.rows.has(id)) : true
		if (hit && (age < RETRY_MS || (age < TTL_MS && !missing))) return hit.rows
		try {
			const rows = new Map((await read(wallet)).map((r) => [r.positionId.toLowerCase(), r]))
			cache.set(wallet, { at: clock(), rows })
			return rows
		} catch (e) {
			console.warn('[worker] LP history read failed:', e instanceof Error ? e.message : e)
			// Keep the last rows and try again in a couple of minutes.
			const rows = hit?.rows ?? new Map<string, StoredRow>()
			cache.set(wallet, { at: clock(), rows })
			return rows
		}
	}

	return async function withStoredHistory(
		wallet: string,
		positions: readonly OpenPosition[],
	): Promise<{ positions: OpenPosition[]; eventsById: Record<string, PositionEvent[]> }> {
		const wants = (p: OpenPosition) => LP_PARSED_EVENT_PROTOCOLS.has(p.protocol) && p.cetusVault == null
		const ids = positions.filter(wants).map((p) => p.id.toLowerCase())
		const eventsById: Record<string, PositionEvent[]> = {}
		if (ids.length === 0) return { positions: [...positions], eventsById }
		const rows = await rowsFor(wallet, ids)
		const out = await Promise.all(
			positions.map(async (p) => {
				const row = wants(p) ? rows.get(p.id.toLowerCase()) : undefined
				if (!row || row.events.length === 0) return p
				try {
					const r = await enrichBluefinOpenPositionWithEvents(p, row.events as PositionEvent[], row.scanPartial)
					eventsById[p.id] = r.events
					return { ...p, ...r.merged }
				} catch (e) {
					console.warn(`[worker] history for ${p.pair} skipped:`, e instanceof Error ? e.message : e)
					return p
				}
			}),
		)
		return { positions: out, eventsById }
	}
}
