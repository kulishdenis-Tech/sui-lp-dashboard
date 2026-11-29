/**
 * IndexedDB snapshot of the last successful portfolio state (balances, open LP,
 * lending books, net worth) per wallet. Lets the app paint the previous state
 * instantly on open while loadAll() revalidates in the background.
 *
 * Own DB so the event-cache and closed-snapshot schemas are never bumped.
 * Node / missing indexedDB → no-op (tests inject a memory map).
 */
import type { LendingSnapshot, NetWorthSnapshot, OpenPosition, TokenBalance } from '@/types'
import { normalizeSuiAddress } from '@mysten/sui/utils'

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

/**
 * Fallback for a device with no local cache: the worker's last full state from the server.
 * Short timeout — it must never delay the normal load.
 */
export async function fetchServerPortfolioState(
	wallet: string,
	fetchImpl: typeof fetch = fetch,
): Promise<PortfolioStateSnapshot | null> {
	try {
		const { apiUrl } = await import('@/utils/deploymentOrigin')
		const url = apiUrl(`/api/portfolio-state?wallet=${encodeURIComponent(portfolioStateKey(wallet))}`)
		const res = await fetchImpl(url, { signal: AbortSignal.timeout(4000) })
		if (!res.ok) return null
		const row = (await res.json()) as PortfolioStateSnapshot
		if (!row || row.schema !== PORTFOLIO_STATE_SCHEMA) return null
		if (!Array.isArray(row.openPositions) || !Array.isArray(row.tokenBalances)) return null
		if (Date.now() - row.savedAt > PORTFOLIO_STATE_MAX_AGE_MS) return null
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
