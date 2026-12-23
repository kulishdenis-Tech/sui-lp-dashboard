/**
 * IndexedDB snapshot of the last successful portfolio state (balances, open LP,
 * lending books, net worth) per wallet. Lets the app paint the previous state
 * instantly on open while loadAll() revalidates in the background.
 *
 * Own DB so the event-cache and closed-snapshot schemas are never bumped.
 * Node / missing indexedDB → no-op (tests inject a memory map).
 */
import type { LendingSnapshot, NetWorthSnapshot, OpenPosition, PositionEvent, TokenBalance } from '@/types'
import { normalizeSuiAddress } from '@mysten/sui/utils'
import { takeEarlyState } from '@/store/earlyState'

const DB_NAME = 'sui_lp_portfolio_state'
const STORE = 'state_by_wallet'
const DB_VERSION = 1
/** Bump when the snapshot shape changes — older rows are ignored. */
export const PORTFOLIO_STATE_SCHEMA = 1
/** Do not resurrect state older than this. */
export const PORTFOLIO_STATE_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000

export type PortfolioStateSnapshot = {
	id: string
	schema: number
	savedAt: number
	tokenBalances: TokenBalance[]
	balancesLastUpdated: number | null
	openPositions: OpenPosition[]
	positionsLastUpdated: number | null
	lendingSnapshot: LendingSnapshot | null
	naviSnapshot: LendingSnapshot | null
	currentSnapshot: LendingSnapshot | null
	suilendSnapshot: LendingSnapshot | null
	scallopSnapshot: LendingSnapshot | null
	lendingLastUpdated: number | null
	netWorth: NetWorthSnapshot | null
	lpInventoryIncomplete: boolean
	lpInventoryIncompleteReason: string | null
	/** LP events behind the history columns, by position id. */
	eventsById?: Record<string, PositionEvent[]>
	/** Added by the API: age on the server's own clock (the browser clock may be off). */
	ageMs?: number
}

const mem = new Map<string, PortfolioStateSnapshot>()

function memoryMode(): boolean {
	if ((globalThis as { __SUI_LP_MEMORY_IDB__?: boolean }).__SUI_LP_MEMORY_IDB__) return true
	return typeof indexedDB === 'undefined'
}

export function portfolioStateKey(wallet: string): string {
	try {
		return normalizeSuiAddress(wallet.trim())
	} catch {
		return wallet.trim().toLowerCase()
	}
}

let dbPromise: Promise<IDBDatabase> | null = null

function openDb(): Promise<IDBDatabase> {
	if (dbPromise) return dbPromise
	dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
		const req = indexedDB.open(DB_NAME, DB_VERSION)
		req.onupgradeneeded = () => {
			if (!req.result.objectStoreNames.contains(STORE)) {
				req.result.createObjectStore(STORE, { keyPath: 'id' })
			}
		}
		req.onsuccess = () => resolve(req.result)
		req.onerror = () => {
			dbPromise = null
			reject(req.error)
		}
		req.onblocked = () => {
			dbPromise = null
			reject(new Error('IDB blocked'))
		}
	})
	return dbPromise
}

function req<T>(r: IDBRequest<T>): Promise<T> {
	return new Promise<T>((resolve, reject) => {
		r.onsuccess = () => resolve(r.result)
		r.onerror = () => reject(r.error)
	})
}

export async function savePortfolioState(
	wallet: string,
	state: Omit<PortfolioStateSnapshot, 'id' | 'schema' | 'savedAt'>,
): Promise<void> {
	const row: PortfolioStateSnapshot = {
		...state,
		id: portfolioStateKey(wallet),
		schema: PORTFOLIO_STATE_SCHEMA,
		savedAt: Date.now(),
	}
	try {
		if (memoryMode()) {
			mem.set(row.id, row)
			return
		}
		const db = await openDb()
		await req(db.transaction(STORE, 'readwrite').objectStore(STORE).put(row))
	} catch {
		/* best effort: cache must never break the app */
	}
}

/** Portfolio history (packed) lives in the same store under its own key. */
export type HistoryCache = { packed: unknown; fullAt: number }
const historyMem = new Map<string, HistoryCache>()
const historyKey = (wallet: string) => `history|${portfolioStateKey(wallet)}`

export async function saveHistoryCache(wallet: string, row: HistoryCache): Promise<void> {
	try {
		if (memoryMode()) {
			historyMem.set(historyKey(wallet), row)
			return
		}
		const db = await openDb()
		await req(db.transaction(STORE, 'readwrite').objectStore(STORE).put({ id: historyKey(wallet), ...row }))
	} catch {
		/* best effort */
	}
}

export async function loadHistoryCache(wallet: string): Promise<HistoryCache | null> {
	try {
		if (memoryMode()) return historyMem.get(historyKey(wallet)) ?? null
		const db = await openDb()
		const row = (await req(db.transaction(STORE, 'readonly').objectStore(STORE).get(historyKey(wallet)))) as
			| HistoryCache
			| undefined
		return row && Number.isFinite(row.fullAt) ? row : null
	} catch {
		return null
	}
}

export async function loadPortfolioState(wallet: string): Promise<PortfolioStateSnapshot | null> {
	const id = portfolioStateKey(wallet)
	try {
		let row: PortfolioStateSnapshot | undefined
		if (memoryMode()) row = mem.get(id)
		else {
			const db = await openDb()
			row = (await req(db.transaction(STORE, 'readonly').objectStore(STORE).get(id))) as
				| PortfolioStateSnapshot
				| undefined
		}
		if (!row || row.schema !== PORTFOLIO_STATE_SCHEMA) return null
		if (Date.now() - row.savedAt > PORTFOLIO_STATE_MAX_AGE_MS) return null
		return row
	} catch {
		return null
	}
}

/** A worker state younger than this replaces a full chain scan in the browser. */
export const SERVER_STATE_FRESH_MS = 5 * 60_000

export function serverStateIsFresh(state: PortfolioStateSnapshot): boolean {
	return !state.lpInventoryIncomplete && (state.ageMs ?? Date.now() - state.savedAt) <= SERVER_STATE_FRESH_MS
}

/** JSON has no NaN: these arrive as null, while the UI tells "unknown" by `Number.isFinite`. */
const NAN_FIELDS = [
	'currentValueUSD', 'depositedUSD', 'pnlUSD', 'pnlPct', 'unclaimedFeeUSD', 'unclaimedRewardUSD', 'daysOpen',
	'lifetimeEarningsUSD', 'vsHodlDeltaUSD', 'aprEstimatePct', 'feesClaimedUSD', 'feesUnclaimedUSD',
	'rewardsClaimedUSD', 'rewardsUnclaimedUSD', 'priceEffectUSD', 'ilUSD', 'realizedPnlUSD', 'fees24hUSD', 'fees7dUSD',
] as const satisfies readonly (keyof OpenPosition)[]

function reviveNaN(p: OpenPosition): OpenPosition {
	const out = { ...p } as Record<string, unknown>
	for (const k of NAN_FIELDS) if (out[k] === null) out[k] = Number.NaN
	return out as unknown as OpenPosition
}

/** Several readers ask for the same state within a moment (first paint, refresh, risk card). */
const SHARED_MS = 5_000
const sharedStates = new Map<string, { at: number; p: Promise<PortfolioStateSnapshot | null> }>()

export function fetchSharedServerState(wallet: string): Promise<PortfolioStateSnapshot | null> {
	const key = portfolioStateKey(wallet)
	const hit = sharedStates.get(key)
	if (hit && Date.now() - hit.at < SHARED_MS) return hit.p
	const p = fetchServerPortfolioState(wallet)
	sharedStates.set(key, { at: Date.now(), p })
	return p
}

/**
 * The worker's last full state from the server.
 * Short timeout — it must never delay the normal load.
 */
export async function fetchServerPortfolioState(
	wallet: string,
	fetchImpl: typeof fetch = fetch,
): Promise<PortfolioStateSnapshot | null> {
	try {
		const { apiUrl } = await import('@/utils/deploymentOrigin')
		const url = apiUrl(`/api/portfolio-state?wallet=${encodeURIComponent(portfolioStateKey(wallet))}`)
		const early = fetchImpl === fetch ? takeEarlyState(portfolioStateKey(wallet)) : null
		const res = (await early) ?? (await fetchImpl(url, { signal: AbortSignal.timeout(6000) }))
		if (!res.ok) return null
		const row = (await res.json()) as PortfolioStateSnapshot
		if (!row || row.schema !== PORTFOLIO_STATE_SCHEMA) return null
		if (!Array.isArray(row.openPositions) || !Array.isArray(row.tokenBalances)) return null
		if (Date.now() - row.savedAt > PORTFOLIO_STATE_MAX_AGE_MS) return null
		// Times in the browser's clock: "updated N min ago" must not depend on clock drift.
		if (typeof row.ageMs === 'number' && Number.isFinite(row.ageMs)) {
			const shift = Date.now() - row.ageMs - row.savedAt
			const move = (t: number | null) => (t == null ? null : t + shift)
			row.savedAt += shift
			row.balancesLastUpdated = move(row.balancesLastUpdated)
			row.positionsLastUpdated = move(row.positionsLastUpdated)
			row.lendingLastUpdated = move(row.lendingLastUpdated)
		}
		row.openPositions = row.openPositions.map(reviveNaN)
		// JSON can't carry bigint: the server writes rawBalance as a decimal string.
		row.tokenBalances = row.tokenBalances.map((t) => {
			try {
				return { ...t, rawBalance: BigInt(t.rawBalance as unknown as string | number | bigint) }
			} catch {
				return { ...t, rawBalance: 0n }
			}
		})
		return row
	} catch {
		return null
	}
}
