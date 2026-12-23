/**
 * Server-side full portfolio state (same shape the client saves to IndexedDB),
 * written by the worker and served by GET /api/portfolio-state so a fresh device
 * (or cleared browser) can paint the whole dashboard instantly.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { overviewCachePath } from '@/services/server/overviewCache'
import type { PortfolioSnapshotResult } from '@/services/server/loadPortfolioSnapshot'
import { EMPTY_NAVI_SNAP } from '@/services/naviService'
import { EMPTY_CURRENT_SNAP } from '@/services/currentService'
import { EMPTY_SUILEND_SNAP } from '@/services/suilendService'
import { EMPTY_SCALLOP_SNAP } from '@/services/scallopLendingService'
import { computeNetWorth } from '@/utils/netWorth'
import {
	PORTFOLIO_STATE_SCHEMA,
	type PortfolioStateSnapshot,
} from '@/store/portfolioStateCache'
import type { LendingSnapshot, OpenPosition, PositionEvent } from '@/types'

export type PortfolioStateCacheFile = {
	version: 1
	updatedAt: number
	wallets: Record<string, PortfolioStateSnapshot>
}

export function portfolioStateCachePath(start = process.cwd()): string {
	return overviewCachePath(start).replace(/overview-cache\.json$/, 'portfolio-state-cache.json')
}

export function readPortfolioStateCache(file: string): PortfolioStateCacheFile {
	try {
		const parsed = JSON.parse(readFileSync(file, 'utf8')) as Partial<PortfolioStateCacheFile>
		const wallets: Record<string, PortfolioStateSnapshot> = {}
		if (parsed?.wallets && typeof parsed.wallets === 'object') {
			for (const [k, v] of Object.entries(parsed.wallets)) {
				if (v && typeof v === 'object' && v.schema === PORTFOLIO_STATE_SCHEMA) {
					wallets[k.toLowerCase()] = v
				}
			}
		}
		return { version: 1, updatedAt: Number(parsed?.updatedAt) || Date.now(), wallets }
	} catch {
		return { version: 1, updatedAt: Date.now(), wallets: {} }
	}
}

/** Atomic write (tmp + rename), compact JSON. */
export function writePortfolioStateCache(file: string, cache: PortfolioStateCacheFile): void {
	if (!existsSync(path.dirname(file))) mkdirSync(path.dirname(file), { recursive: true })
	const tmp = `${file}.${process.pid}.${Date.now()}.tmp`
	writeFileSync(tmp, JSON.stringify(cache, (_k, v) => (typeof v === 'bigint' ? v.toString() : v)), 'utf8')
	renameSync(tmp, file)
}

/**
 * Build the client-shaped state from a worker load. Returns null when the load was
 * incomplete (never overwrite a good saved state with a partial one).
 */
export function buildPortfolioState(
	wallet: string,
	loaded: { full: PortfolioSnapshotResult; positions: OpenPosition[]; eventsById?: Record<string, PositionEvent[]> },
	now = Date.now(),
	/** Accept an incomplete load (flagged lpInventoryIncomplete) — used only when no saved state exists yet. */
	allowIncomplete = false,
): PortfolioStateSnapshot | null {
	const { full, positions } = loaded
	const raw = full.raw
	if (!raw || !full.snapshot) return null
	if (full.incomplete && !allowIncomplete) return null

	const books: LendingSnapshot[] = [
		raw.lending,
		raw.navi ?? EMPTY_NAVI_SNAP,
		raw.current ?? EMPTY_CURRENT_SNAP,
		raw.suilend ?? EMPTY_SUILEND_SNAP,
		raw.scallop ?? EMPTY_SCALLOP_SNAP,
	]
	const hfs = books
		.map((b) => b.healthFactor)
		.filter((h): h is number => h != null && Number.isFinite(h))
	// Same merge as client loadAll → recomputeNetWorth.
	const merged: LendingSnapshot = {
		...raw.lending,
		totalSuppliedUSD: books.reduce((s, b) => s + (b.totalSuppliedUSD || 0), 0),
		totalBorrowedUSD: books.reduce((s, b) => s + (b.totalBorrowedUSD || 0), 0),
		netValueUSD: books.reduce((s, b) => s + (b.netValueUSD || 0), 0),
		supplies: books.flatMap((b) => b.supplies),
		borrows: books.flatMap((b) => b.borrows),
		healthFactor: hfs.length ? Math.min(...hfs) : null,
		rewardsToClaim: books.flatMap((b) => b.rewardsToClaim),
		protocol: 'AlphaLend+Navi+Current+Suilend+Scallop',
	}

	return {
		id: wallet.toLowerCase(),
		schema: PORTFOLIO_STATE_SCHEMA,
		savedAt: now,
		tokenBalances: raw.tokenBalances,
		balancesLastUpdated: now,
		openPositions: positions,
		positionsLastUpdated: now,
		lendingSnapshot: raw.lending,
		naviSnapshot: raw.navi,
		currentSnapshot: raw.current,
		suilendSnapshot: raw.suilend,
		scallopSnapshot: raw.scallop,
		lendingLastUpdated: now,
		netWorth: computeNetWorth(raw.tokenBalances, positions, merged, raw.walletVisibleUSD),
		lpInventoryIncomplete: full.incomplete,
		lpInventoryIncompleteReason: full.incomplete ? 'worker: partial load' : null,
		...(loaded.eventsById && Object.keys(loaded.eventsById).length > 0 ? { eventsById: loaded.eventsById } : {}),
	}
}

/** Why buildPortfolioState would return null (for worker logs). */
export function portfolioStateSkipReason(full: PortfolioSnapshotResult): string | null {
	if (!full.raw) return 'no raw'
	if (!full.snapshot) return 'no snapshot'
	if (full.incomplete) return 'incomplete'
	return null
}
