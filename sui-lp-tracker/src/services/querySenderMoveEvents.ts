/**
 * GraphQL-backed `queryEvents` with `SenderAndMoveEventType` — per-protocol history
 * without a shared wallet TX window (TZ P0-3/P0-4).
 *
 * Move types are scanned in parallel (bounded concurrency) so multi-type protocols
 * (Bluefin/Momentum/Cetus) do not page sequentially.
 */
import { normalizeSuiAddress } from '@mysten/sui/utils'
import { suiClient } from '@/services/suiClient'

export type ChainEventPageRow = {
	type: string
	parsedJson?: unknown
	id: { eventSeq: string; txDigest: string }
	timestampMs: string | number | null | undefined
}

export type SenderMoveScanResult = {
	events: ChainEventPageRow[]
	/** True when any type hit the page cap (older events may exist) or failed. */
	partial: boolean
	/** Event count per Move type path (0 = typed query empty for that path). */
	byType: Record<string, number>
	/** Types that returned 0 events (caller may fall back per-type). */
	emptyTypes: string[]
	/**
	 * `sender`: one wallet-wide newest-first scan reached the cutoff and was filtered locally, so an
	 * empty type really has no new events. `typed`: one query per Move type (may miss a renamed type).
	 */
	via: 'sender' | 'typed'
}

const DEFAULT_PAGE_SIZE = 50
const DEFAULT_MAX_PAGES_PER_TYPE = 40
const PAGE_TIMEOUT_MS = 12_000
const DEFAULT_TYPE_CONCURRENCY = 3

async function mapPool<T, R>(items: T[], concurrency: number, fn: (item: T) => Promise<R>): Promise<R[]> {
	const out: R[] = new Array(items.length)
	let next = 0
	async function worker() {
		for (;;) {
			const i = next++
			if (i >= items.length) return
			out[i] = await fn(items[i]!)
		}
	}
	await Promise.all(Array.from({ length: Math.min(concurrency, Math.max(1, items.length)) }, () => worker()))
	return out
}

/** Warm scans read the wallet's own recent events once; every protocol filters the same rows. */
const WINDOW_MAX_PAGES = 6
const WINDOW_TTL_MS = 15_000
type SenderWindow = { at: number; cutoff: number; rows: Promise<ChainEventPageRow[] | null> }
const senderWindows = new Map<string, SenderWindow>()

export function clearSenderWindowCache(): void {
	senderWindows.clear()
}

/** `0x…::module::Struct` without type arguments, package id normalized. */
export function moveStructKey(type: string): string {
	const base = type.split('<')[0]!.trim()
	const at = base.indexOf('::')
	if (at < 0) return base
	try {
		return normalizeSuiAddress(base.slice(0, at)) + base.slice(at)
	} catch {
		return base
	}
}

/** All events sent by the wallet since `cutoff`, or null when the window is longer than the page cap. */
async function readSenderWindow(sender: string, cutoff: number, pageSize: number): Promise<ChainEventPageRow[] | null> {
	const rows: ChainEventPageRow[] = []
	let cursor: unknown
	for (let page = 0; page < WINDOW_MAX_PAGES; page++) {
		const r = await Promise.race([
			suiClient.queryEvents({
				query: { Sender: sender } as never,
				cursor: cursor as never,
				limit: pageSize,
				order: 'descending',
			}),
			new Promise<never>((_, rej) =>
				setTimeout(() => rej(new Error('queryEvents-page-timeout')), PAGE_TIMEOUT_MS),
			),
		])
		for (const ev of r.data) {
			const ms = ev.timestampMs != null ? Number(ev.timestampMs) : NaN
			// Without a timestamp the cutoff cannot be proven: let the typed scan decide.
			if (!Number.isFinite(ms)) return null
			if (Math.floor(ms / 1000) < cutoff) return rows
			rows.push(ev as unknown as ChainEventPageRow)
		}
		if (!r.hasNextPage || !r.nextCursor) return rows
		cursor = r.nextCursor
	}
	return null
}

function senderWindow(sender: string, cutoff: number, pageSize: number): Promise<ChainEventPageRow[] | null> {
	const hit = senderWindows.get(sender)
	if (hit && Date.now() - hit.at < WINDOW_TTL_MS && hit.cutoff <= cutoff) return hit.rows
	const rows = readSenderWindow(sender, cutoff, pageSize).catch((e) => {
		console.warn('[sender-move-scan] window scan failed', e instanceof Error ? e.message : e)
		return null
	})
	senderWindows.set(sender, { at: Date.now(), cutoff, rows })
	return rows
}

/** Every event the wallet sent since `sinceSec`, newest first; null when there are too many or the read failed. */
export function recentWalletEvents(sender: string, sinceSec: number): Promise<ChainEventPageRow[] | null> {
	return senderWindow(sender, sinceSec, DEFAULT_PAGE_SIZE)
}

type TypeScan = { type: string; events: ChainEventPageRow[]; count: number; partial: boolean }

async function scanOneType(
	sender: string,
	type: string,
	maxPages: number,
	pageSize: number,
	cutoff: number,
): Promise<TypeScan> {
	const events: ChainEventPageRow[] = []
	let cursor: unknown
	let typePartial = false
	let typeCount = 0
	for (let page = 0; page < maxPages; page++) {
		try {
			const r = await Promise.race([
				suiClient.queryEvents({
					query: {
						SenderAndMoveEventType: { sender, type },
					} as never,
					cursor: cursor as never,
					limit: pageSize,
					order: 'descending',
				}),
				new Promise<never>((_, rej) =>
					setTimeout(() => rej(new Error('queryEvents-page-timeout')), PAGE_TIMEOUT_MS),
				),
			])
			let reachedCutoff = false
			for (const ev of r.data) {
				const rawMs = ev.timestampMs != null ? Number(ev.timestampMs) : NaN
				const tsSec = Number.isFinite(rawMs) ? Math.floor(rawMs / 1000) : 0
				if (tsSec < cutoff) {
					reachedCutoff = true
					break
				}
				events.push(ev as unknown as ChainEventPageRow)
				typeCount++
			}
			if (reachedCutoff) break
			if (!r.hasNextPage || !r.nextCursor) break
			cursor = r.nextCursor
			if (page === maxPages - 1) typePartial = true
		} catch (e) {
			console.warn('[sender-move-scan] type failed', type.slice(0, 48), e)
			typePartial = true
			break
		}
	}
	return { type, events, count: typeCount, partial: typePartial }
}

/**
 * For each Move event type, page `SenderAndMoveEventType` newest-first.
 * Types that return empty still count as attempted (caller may fall back).
 */
export async function querySenderAndMoveEventTypes(
	sender: string,
	moveEventTypes: readonly string[],
	options?: {
		maxPagesPerType?: number
		pageSize?: number
		/** Stop when event tsSec falls below this (warm/delta). */
		stopBeforeTsSec?: number
		/** Parallel Move-type scans (default 3). */
		typeConcurrency?: number
	},
): Promise<SenderMoveScanResult> {
	const maxPages = options?.maxPagesPerType ?? DEFAULT_MAX_PAGES_PER_TYPE
	const pageSize = options?.pageSize ?? DEFAULT_PAGE_SIZE
	const cutoff = options?.stopBeforeTsSec ?? -Infinity
	const concurrency = Math.max(
		1,
		Math.min(8, options?.typeConcurrency ?? DEFAULT_TYPE_CONCURRENCY),
	)

	if (Number.isFinite(cutoff) && cutoff > 0) {
		const window = await senderWindow(sender, cutoff, pageSize)
		if (window) {
			const pathByKey = new Map(moveEventTypes.map((t) => [moveStructKey(t), t]))
			const byType: Record<string, number> = Object.fromEntries(moveEventTypes.map((t) => [t, 0]))
			const events: ChainEventPageRow[] = []
			for (const ev of window) {
				const path = pathByKey.get(moveStructKey(ev.type))
				// The shared window may reach further back than this caller asked for.
				if (!path || Math.floor(Number(ev.timestampMs) / 1000) < cutoff) continue
				byType[path] = (byType[path] ?? 0) + 1
				events.push(ev)
			}
			return {
				events,
				partial: false,
				byType,
				emptyTypes: moveEventTypes.filter((t) => byType[t] === 0),
				via: 'sender',
			}
		}
	}

	const scans = await mapPool([...moveEventTypes], concurrency, (type) =>
		scanOneType(sender, type, maxPages, pageSize, cutoff),
	)

	const out: ChainEventPageRow[] = []
	const seen = new Set<string>()
	const byType: Record<string, number> = {}
	let partial = false

	for (const s of scans) {
		byType[s.type] = s.count
		if (s.partial) partial = true
		for (const ev of s.events) {
			const seq = ev.id?.eventSeq != null ? String(ev.id.eventSeq) : '0'
			const dig = ev.id?.txDigest ?? ''
			const key = `${dig}|${seq}|${ev.type}`
			if (seen.has(key)) continue
			seen.add(key)
			out.push(ev)
		}
	}

	const emptyTypes = Object.entries(byType)
		.filter(([, n]) => n === 0)
		.map(([t]) => t)

	return { events: out, partial, byType, emptyTypes, via: 'typed' }
}
