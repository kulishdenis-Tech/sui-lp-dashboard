import { COINGECKO_IDS_BY_SYMBOL } from '@/config/priceSources'
import { apiUrl } from '@/utils/deploymentOrigin'

/**
 * CoinGecko is only a helper here: the 24h change of coins whose DEX sources give none, and the last
 * fallback for a price. The free plan has 10,000 calls a month, and it ran out on the second day: every
 * price read asked for its own set of coins, with a 30 s cache in each process.
 *
 * Now one request asks for all known coins, its answer serves for 15 minutes, and the server processes
 * share it through a file (server/coingeckoCacheDisk.ts). That is at most ~3,000 calls a month in total.
 * The browser never calls CoinGecko itself: it reads the server's copy from `/api/coingecko`.
 */
export type CgRow = {
	usd: number
	usd_24h_change?: number
	/** The refresh failed and this is the previous answer: good enough for a 24h change, not for a price. */
	stale?: boolean
}
export type CgSnapshot = {
	rows: Record<string, CgRow>
	/** When CoinGecko gave these rows (ms). */
	at: number
	/** No request before this time (ms): one is on its way, or the last one failed. */
	retryAt: number
}
/** Where the server processes share the answer. */
export type CgStore = { load: () => CgSnapshot | null; save: (s: CgSnapshot) => void }

export const CG_TTL_MS = 15 * 60_000
export const CG_STALE_MAX_MS = 45 * 60_000
const RETRY_FAILED_MS = 5 * 60_000
const RETRY_LIMIT_MS = 15 * 60_000
/** Other processes leave the refresh to the one that has started it. */
const CLAIM_MS = 30_000
const TIMEOUT_MS = 8_000

const ALL_IDS = [...new Set(Object.values(COINGECKO_IDS_BY_SYMBOL))].sort()
const EMPTY: CgSnapshot = { rows: {}, at: 0, retryAt: 0 }

let store: CgStore | null = null
let mem: CgSnapshot = EMPTY
let inflight: Promise<void> | null = null

export function setCoingeckoStore(s: CgStore | null): void {
	store = s
}

/** Map e.g. "SUI" → "sui" for CG ids. */
export function coingeckoIdForSymbol(symbol: string): string | null {
	return COINGECKO_IDS_BY_SYMBOL[symbol.toUpperCase()] ?? null
}

function serverKey(): string | null {
	const key = process.env.COINGECKO_API_KEY ?? process.env.VITE_COINGECKO_API_KEY
	return key && key.length >= 3 ? key : null
}

function usableRows(raw: unknown): Record<string, CgRow> {
	const rows: Record<string, CgRow> = {}
	if (!raw || typeof raw !== 'object') return rows
	for (const [id, v] of Object.entries(raw as Record<string, CgRow | null>)) {
		if (typeof v?.usd !== 'number') continue
		rows[id] = { usd: v.usd, ...(typeof v.usd_24h_change === 'number' ? { usd_24h_change: v.usd_24h_change } : {}) }
	}
	return rows
}

type Answer = { rows: Record<string, CgRow>; at: number } | { limited: boolean }

/** Server: straight to CoinGecko, with the key and, when that fails, once without it. */
async function askCoingecko(): Promise<Answer> {
	const url =
		`https://api.coingecko.com/api/v3/simple/price?ids=${ALL_IDS.join(',')}` +
		'&vs_currencies=usd&include_24hr_change=true'
	const key = serverKey()
	const ways: Record<string, string>[] = key ? [{ 'x-cg-demo-api-key': key }, {}] : [{}]
	let limited = false
	for (const headers of ways) {
		try {
			const r = await fetch(url, { headers, signal: AbortSignal.timeout(TIMEOUT_MS) })
			limited ||= r.status === 429
			if (!r.ok) continue
			const rows = usableRows(await r.json())
			if (Object.keys(rows).length > 0) return { rows, at: Date.now() }
		} catch {
			/* no answer: try the next way */
		}
	}
	return { limited }
}

/** Browser: the copy the server keeps. */
async function askServer(): Promise<Answer> {
	try {
		const r = await fetch(apiUrl('/api/coingecko'), { signal: AbortSignal.timeout(TIMEOUT_MS) })
		if (r.ok) {
			const s = (await r.json()) as Partial<CgSnapshot>
			const rows = usableRows(s.rows)
			if (Object.keys(rows).length > 0 && typeof s.at === 'number') return { rows, at: s.at }
		}
	} catch {
		/* no server copy */
	}
	return { limited: false }
}

function keep(s: CgSnapshot): void {
	mem = s
	store?.save(s)
}

async function refresh(): Promise<void> {
	const shared = store?.load()
	if (shared && (shared.at > mem.at || shared.retryAt > mem.retryAt)) mem = shared
	const now = Date.now()
	if (now - mem.at < CG_TTL_MS || now < mem.retryAt) return
	keep({ ...mem, retryAt: now + CLAIM_MS })
	const a = await (typeof window === 'undefined' ? askCoingecko() : askServer())
	if ('rows' in a) {
		// The server's copy can already be old here (its own refresh failed): do not ask again at once.
		keep({ rows: a.rows, at: a.at, retryAt: Date.now() - a.at < CG_TTL_MS ? 0 : Date.now() + RETRY_FAILED_MS })
	} else keep({ ...mem, retryAt: Date.now() + (a.limited ? RETRY_LIMIT_MS : RETRY_FAILED_MS) })
}

/** The answer that is valid now, refreshed when it is time. */
export async function coingeckoSnapshot(): Promise<CgSnapshot> {
	const now = Date.now()
	if (now - mem.at >= CG_TTL_MS && (now >= mem.retryAt || inflight)) {
		inflight ??= refresh().finally(() => {
			inflight = null
		})
		await inflight
	}
	return mem
}

/** USD price + 24h change for the asked ids; ids without an answer are left out. */
export async function coingeckoSimpleBatch(ids: string[]): Promise<Record<string, CgRow>> {
	if (ids.length === 0) return {}
	const { rows, at } = await coingeckoSnapshot()
	const age = Date.now() - at
	const out: Record<string, CgRow> = {}
	if (age >= CG_STALE_MAX_MS) return out
	for (const id of ids) {
		const row = rows[id]
		if (row) out[id] = age < CG_TTL_MS ? row : { ...row, stale: true }
	}
	return out
}

export function _resetCoingeckoBatchCacheForTests(): void {
	mem = EMPTY
	inflight = null
	store = null
}
