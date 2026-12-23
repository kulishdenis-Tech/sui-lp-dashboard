import type {
	ClosedPosition,
	LendingSnapshot,
	OpenPosition,
	PositionEvent,
	TokenBalance,
} from '@/types'
import { create } from 'zustand'
import { persistManualAddress, readStoredManualAddress, sanitizePastedAddressInput } from '@/utils/manualAddressStorage'
import { isValidSuiAddress, normalizeSuiAddress } from '@mysten/sui/utils'
import { suiClient } from '@/services/suiClient'
import { getWalletBalance } from '@/services/balanceService'
import { isBluefinLazyUnclaimedEnabled, isLpLazyClosedEnabled } from '@/services/lpFeatureFlags'
import { PORTFOLIO_LP_SOURCE_IDS } from '@/services/portfolioLpSourceIds'
import {
	fetchServerLpHistory,
	serverHistoryToClosedPositions,
	serverHistoryToEventsMap,
} from '@/services/serverLpHistoryApi'
import { mergeLpHistoryEvents, positionDeltaSince, seedServerLpDeltaCursors } from '@/services/lpHistoryDelta'
import {
	clearClosedPositionsSnapshot,
	loadClosedPositionsSnapshot,
	saveClosedPositionsSnapshot,
} from '@/services/closedPositionsIdb'
import {
	EMPTY_CURRENT_SNAP,
	EMPTY_NAVI_SNAP,
	EMPTY_SCALLOP_SNAP,
	EMPTY_SUILEND_SNAP,
} from '@/services/lendingEmptySnaps'
import {
	invalidateAllAdapterCaches,
	ensureLpWalletScanSession,
	enrichAllBluefinOpenPositions,
	enrichBluefinOpenPositionWithEvents,
	getLendingPositions,
	getNaviPositions,
	getCurrentPositions,
	getSuilendPositions,
	getScallopPositions,
	getMomentumPositions,
	getBluefinSpotPositions,
	hydrateBluefinUnclaimedBatch,
	getCetusPositions,
	getCetusDlmmPositions,
	getCetusVaultPositions,
	getHaedalVaultPositions,
	getHaedalLendingVaultPositions,
	getCurrentEarnVaultPositions,
	getCurrentMultiplyVaultPositions,
	enrichAllCetusOpenPositions,
	readNewPositionHistory,
	enrichHaedalVaultPositions,
	getTurbosPositions,
	scanTurbosPositionEvents,
	invalidateCetusEventCache,
	getAftermathFarmsPositions,
	scanUnsupportedInventory,
	fetchClosedFromAdapters,
	getClosedPositions,
} from '@/store/appStoreLoaders'
import {
	fetchSharedServerState,
	loadPortfolioState,
	savePortfolioState,
	serverStateIsFresh,
	type PortfolioStateSnapshot,
} from '@/store/portfolioStateCache'
import { rememberWallet } from '@/store/earlyState'
import { mergeServerPositions, positionsMissingHistory } from '@/store/serverStateMerge'
import { classifyAllBalances, sumVisibleWalletUSD } from '@/services/tokenClassifier'
import { TURBOS_ENRICH_CONCURRENCY } from '@/utils/constants'
import { mapPool } from '@/utils/concurrency'
import { computeNetWorth } from '@/utils/netWorth'
import {
	walletStatusOnFailure,
	walletStatusOnLoadStart,
	walletStatusOnSuccess,
	type WalletBalancesStatus,
} from '@/pages/overviewLab/overviewSourceStatus'
import type { NetWorthSnapshot } from '@/types'

/** Збільшується кожен `loadAll` — старі відповіді не перезаписують UI. */
let _portfolioLoadGen = 0
let _closedLoadGen = 0
/** Last address whose open positions are currently shown (incremental refresh). */
let _openPositionsAddress: string | null = null
/** Last address whose closed positions are shown / IDB-hydrated. */
let _closedPositionsAddress: string | null = null

export type LoadAllOptions = {
	/** Оновити DexScreener/фолбеки, ігноруючи 5хв mem (кнопка Refresh). */
	forceRefreshPrices?: boolean
	/** Cold-scan LP events; skip Supabase history hydrate (Force rescan). */
	forceRescanLpHistory?: boolean
}

/**
 * Один «хвіст» промісів на адресу: жодних паралельних `loadAll` для тієї ж адреси.
 */
const _TAIL_MAP_MAX = 8
const _portfolioLoadTailByAddress = new Map<string, Promise<void>>()

function enqueuePortfolioLoad(address: string, worker: () => Promise<void>): Promise<void> {
	const prev = _portfolioLoadTailByAddress.get(address) ?? Promise.resolve()
	const next = prev.catch(() => {}).then(() => worker())
	_portfolioLoadTailByAddress.set(address, next)
	if (_portfolioLoadTailByAddress.size > _TAIL_MAP_MAX) {
		const oldest = _portfolioLoadTailByAddress.keys().next().value
		if (oldest != null) _portfolioLoadTailByAddress.delete(oldest)
	}
	return next
}

export type AppTab = 'balance' | 'lp' | 'lending'
/** Legacy tab id — normalized away (Analytics merged into Overview). */
export type LegacyAppTab = AppTab | 'analytics'

interface AppState {
	tokenBalances: TokenBalance[]
	isLoadingBalances: boolean
	balancesLastUpdated: number | null
	/** Structured wallet balance load status — do not infer from lastLoadError text. */
	walletBalancesStatus: WalletBalancesStatus
	walletBalancesError: string | null
	openPositions: OpenPosition[]
	closedPositions: ClosedPosition[]
	/** Фонове завантаження закритих LP (не блокує Open tab). */
	isLoadingClosed: boolean
	/** Закриті ще не запитувались (lazy) або йдуть у фоні. */
	closedCountPending: boolean
	/** Why the closed list may miss old positions (null: complete). Separate from the open inventory. */
	closedScanReason: string | null
	isLoadingPositions: boolean
	/** Last successful LP open-positions settle (ms). */
	positionsLastUpdated: number | null
	/** Where the rows on screen came from: the server worker's state or a scan in this browser. */
	portfolioSource: 'server' | 'live' | null
	/** Repeat Refresh / auto-refresh while previous rows stay on screen. */
	isRefreshing: boolean
	positionsError: string | null
	lastLoadError: string | null
	lendingSnapshot: LendingSnapshot | null
	naviSnapshot: LendingSnapshot | null
	currentSnapshot: LendingSnapshot | null
	suilendSnapshot: LendingSnapshot | null
	scallopSnapshot: LendingSnapshot | null
	isLoadingLending: boolean
	lendingError: string | null
	/** Last successful lending settle for all protocols (ms). */
	lendingLastUpdated: number | null
	positionEvents: Record<string, PositionEvent[]>
	loadingEvents: Record<string, boolean>
	/** Unsupported inventory owned-scan truncated / failed → UI «scan incomplete». */
	lpInventoryIncomplete: boolean
	lpInventoryIncompleteReason: string | null
	activeTab: AppTab
	protocolFilter: string
	netWorth: NetWorthSnapshot | null
	/** Read-only: address pasted for Cursor / no extension (takes priority over connected wallet). */
	manualViewAddress: string | null
	setManualViewAddress: (raw: string) => { ok: true } | { ok: false; error: string }
	clearManualViewAddress: () => void
	loadAll: (address: string, options?: LoadAllOptions) => Promise<void>
	/** Завантажити закриті LP (вкладка Closed або eager load). */
	loadClosedPositions: (
		address: string,
		options?: { forceRefresh?: boolean; reconcileOnly?: boolean; refreshScan?: boolean; source?: 'server' },
	) => Promise<void>
	setActiveTab: (t: AppTab | LegacyAppTab) => void
	setProtocolFilter: (f: string) => void
	clearPortfolio: () => void
}

function shouldApplyPortfolioLoad(get: () => AppState, loadAddress: string): boolean {
	const pin = get().manualViewAddress
	return pin == null || pin === loadAddress
}

function eventsFromClosed(closed: ClosedPosition[]): Record<string, PositionEvent[]> {
	return Object.fromEntries(
		closed
			.filter((cp) => (cp.events?.length ?? 0) > 0)
			.map((cp) => [cp.id, cp.events!]),
	)
}

function mergeNewClosed(existing: ClosedPosition[], added: ClosedPosition[]): ClosedPosition[] {
	const known = new Set(existing.map((p) => p.id.toLowerCase()))
	const fresh = added.filter((p) => !known.has(p.id.toLowerCase()))
	return [...fresh, ...existing].sort((a, b) => (b.closedAt ?? 0) - (a.closedAt ?? 0))
}

const EMPTY_LEND: LendingSnapshot = {
	supplies: [],
	borrows: [],
	totalSuppliedUSD: 0,
	totalBorrowedUSD: 0,
	netValueUSD: 0,
	healthFactor: null,
	rewardsToClaim: [],
	protocol: 'AlphaLend',
}

function softRpcUserMessage(msg: string): string {
	if (/429|rate limit|Too Many|too frequent/i.test(msg)) {
		return 'Sui RPC rate-limited (429). Backup nodes were tried — wait ~20s and Refresh.'
	}
	if (
		/no available nodes|no longer available|has been deprecated|Unexpected status code: 50[23]|Unexpected status code: 404|All RPC providers failed/i.test(
			msg,
		)
	) {
		return 'Public Sui JSON-RPC nodes are down or overloaded. Set VITE_SUI_RPC_URL to a keyed provider (Ankr / Alchemy / BlockVision) and restart dev.'
	}
	return msg
}

function appendErr(existing: string | null, msg: string): string {
	const next = softRpcUserMessage(msg)
	if (!next) return existing ?? ''
	if (!existing) return next
	if (existing === next || existing.includes(next)) return existing
	return `${existing}; ${next}`
}

export const useAppStore = create<AppState>((set, get) => ({
	tokenBalances: [],
	isLoadingBalances: false,
	balancesLastUpdated: null,
	walletBalancesStatus: 'idle',
	walletBalancesError: null,
	openPositions: [],
	closedPositions: [],
	isLoadingClosed: false,
	closedCountPending: false,
	closedScanReason: null,
	isLoadingPositions: false,
	positionsLastUpdated: null,
	isRefreshing: false,
	portfolioSource: null,
	positionsError: null,
	lastLoadError: null,
	lendingSnapshot: null,
	naviSnapshot: null,
	currentSnapshot: null,
	suilendSnapshot: null,
	scallopSnapshot: null,
	isLoadingLending: false,
	lendingError: null,
	lendingLastUpdated: null,
	positionEvents: {},
	loadingEvents: {},
	lpInventoryIncomplete: false,
	lpInventoryIncompleteReason: null,
	activeTab: 'balance',
	protocolFilter: 'all',
	netWorth: null,
	manualViewAddress: readStoredManualAddress(),
	setManualViewAddress: (raw) => {
		const t = sanitizePastedAddressInput(raw)
		if (!t) {
			return { ok: false, error: 'Empty address' }
		}
		let normalized: string
		try {
			normalized = normalizeSuiAddress(t)
		} catch {
			return { ok: false, error: 'Invalid Sui address format' }
		}
		if (!isValidSuiAddress(normalized)) {
			return { ok: false, error: 'Not a valid Sui address' }
		}
		persistManualAddress(normalized)
		_openPositionsAddress = null
		_closedPositionsAddress = null
		set({
			manualViewAddress: normalized,
			tokenBalances: [],
			balancesLastUpdated: null,
			walletBalancesStatus: 'idle',
			walletBalancesError: null,
			openPositions: [],
			closedPositions: [],
			isLoadingClosed: false,
			closedCountPending: false,
			positionsLastUpdated: null,
			lendingSnapshot: null,
			naviSnapshot: null,
			currentSnapshot: null,
			suilendSnapshot: null,
			scallopSnapshot: null,
			lendingLastUpdated: null,
			netWorth: null,
			positionsError: null,
			lastLoadError: null,
			lendingError: null,
			positionEvents: {},
			loadingEvents: {},
			lpInventoryIncomplete: false,
			lpInventoryIncompleteReason: null,
			isRefreshing: false,
		})
		queueMicrotask(() => {
			const load = get().loadAll
			void load(normalized)
		})
		return { ok: true }
	},
	clearManualViewAddress: () => {
		persistManualAddress(null)
		set({ manualViewAddress: null })
	},
	setActiveTab: (activeTab) => {
		const next = (activeTab as LegacyAppTab) === 'analytics' ? 'balance' : activeTab
		set({ activeTab: next as AppTab })
	},
	setProtocolFilter: (protocolFilter) => set({ protocolFilter }),
	clearPortfolio: () => {
		_openPositionsAddress = null
		_closedPositionsAddress = null
		set((s) => ({
			tokenBalances: [],
			balancesLastUpdated: null,
			walletBalancesStatus: 'idle',
			walletBalancesError: null,
			openPositions: [],
			closedPositions: [],
			isLoadingClosed: false,
			closedCountPending: false,
			positionsLastUpdated: null,
			lendingSnapshot: null,
			naviSnapshot: null,
			currentSnapshot: null,
			suilendSnapshot: null,
			scallopSnapshot: null,
			lendingLastUpdated: null,
			netWorth: null,
			positionsError: null,
			lastLoadError: null,
			lendingError: null,
			positionEvents: {},
			loadingEvents: {},
			lpInventoryIncomplete: false,
			lpInventoryIncompleteReason: null,
			manualViewAddress: s.manualViewAddress,
			isRefreshing: false,
		}))
	},

	loadAll: async (address, options) =>
		enqueuePortfolioLoad(address, async () => {
			// Parity guard: server snapshot registry must include the same LP families (incl. DLMM).
			if (!PORTFOLIO_LP_SOURCE_IDS.includes('cetus-dlmm')) {
				throw new Error('portfolioLpSources registry missing cetus-dlmm')
			}
			if (!shouldApplyPortfolioLoad(get, address)) return
			rememberWallet(address)

			// The worker reads the same data every ~90 s next to a fast RPC. Use it unless the user asked for a
			// live read (Refresh, after a transaction) or it is missing, old or partial.
			if (options?.forceRefreshPrices !== true && options?.forceRescanLpHistory !== true) {
				const hasRows = _openPositionsAddress === address && get().netWorth != null
				set(
					hasRows
						? { isRefreshing: true }
						: { isLoadingBalances: true, isLoadingPositions: true, isLoadingLending: true },
				)
				const state = await fetchSharedServerState(address).catch(() => null)
				if (!shouldApplyPortfolioLoad(get, address)) return
				if (state && serverStateIsFresh(state)) {
					applyServerState(address, state)
					return
				}
			}

			const toMsg = (e: unknown) => (e instanceof Error ? e.message : 'Request failed')
			const myGen = ++_portfolioLoadGen
			// Keep prior rows visible while refresh runs (stale-while-revalidate).
			const keepExisting =
				_openPositionsAddress === address &&
				options?.forceRescanLpHistory !== true &&
				(get().openPositions.length > 0 ||
					get().tokenBalances.length > 0 ||
					get().netWorth != null ||
					get().lendingSnapshot != null ||
					get().naviSnapshot != null ||
					get().currentSnapshot != null)
			_openPositionsAddress = address

			const prevWallet = {
				status: get().walletBalancesStatus,
				error: get().walletBalancesError,
				observedAtMs: get().balancesLastUpdated,
			}
			const nextWallet = walletStatusOnLoadStart(keepExisting, prevWallet)
			set({
				isLoadingBalances: keepExisting ? false : true,
				isLoadingPositions: true,
				isRefreshing: keepExisting,
				portfolioSource: 'live',
				isLoadingLending: keepExisting ? false : true,
				...(keepExisting
					? {}
					: {
							openPositions: [] as OpenPosition[],
							closedPositions: [] as ClosedPosition[],
							isLoadingClosed: !isLpLazyClosedEnabled(),
							closedCountPending: isLpLazyClosedEnabled(),
							positionsLastUpdated: null,
							lendingLastUpdated: null,
							balancesLastUpdated: null,
						}),
				positionsError: null,
				lendingError: null,
				lastLoadError: null,
				walletBalancesStatus: nextWallet.status,
				walletBalancesError: nextWallet.error,
			})
			if (!keepExisting) _closedPositionsAddress = null

			if (options?.forceRescanLpHistory) {
				invalidateAllAdapterCaches(address)
			}
			const priceOpts = { forceRefreshPrices: options?.forceRefreshPrices === true }
			const skipServerLp = options?.forceRescanLpHistory === true
			/** Warm open events from Supabase (watchlist) — seed bf/mmt enrich without wiping USD. */
			const serverOpenPromise = skipServerLp
				? Promise.resolve(null)
				: fetchServerLpHistory(address, 'open').catch(() => null)
			// Server last_event_ts becomes the IDB cutoff before the wallet scan.
			// Force rescan leaves this unset so the button still does a cold pass.
			const seedCursorPromise = serverOpenPromise.then(async (server) => {
				if (!server?.positions?.length) return
				await seedServerLpDeltaCursors(address, server.positions)
			})

			/** Спільна session для enrichment bf/mmt — стартує лише коли потрібна, не на початку loadAll. */
			let enrichSessionPromise: Promise<Awaited<ReturnType<typeof ensureLpWalletScanSession>>> | null =
				null
			const getEnrichSession = () => {
				if (!enrichSessionPromise) {
					// Refresh (forceRefreshPrices) also re-runs warm delta so fresh
					// collect_fee / collect_reward show up without requiring Force rescan.
					enrichSessionPromise = seedCursorPromise.then(() =>
						ensureLpWalletScanSession(address, {
							forceRefresh: skipServerLp || priceOpts.forceRefreshPrices,
						}),
					)
				}
				return enrichSessionPromise
			}

			// Generation + address staleness guard
			const isStale = () =>
				myGen !== _portfolioLoadGen || !shouldApplyPortfolioLoad(get, address)

			const runBfMmtEnrichment = (positions: OpenPosition[]) => {
				if (positions.length === 0) return
				markEnriching(positions)
				void (async () => {
					try {
						const server = await serverOpenPromise
						const seed = server ? serverHistoryToEventsMap(server.positions) : undefined
						// Always merge on-chain session (warm IDB delta). Seed alone freezes
						// History at last cron sync — fresh UserFeeCollected / UserRewardCollected
						// would never appear after claim.
						const session = await getEnrichSession()
						const rows = await enrichAllBluefinOpenPositions(address, positions, {
							session,
							seedEventsByPositionId: seed,
						})
						applyEnrichRows(rows.map((r) => ({ id: r.id, evs: r.events, merged: r.merged })))
					} catch {
						set((st) => {
							const upd = { ...st.loadingEvents }
							for (const p of positions) delete upd[p.id]
							return { loadingEvents: upd }
						})
					}
				})()
			}

			// Balance is needed for netWorth — track when it's ready
			let walletVisibleUSD: number | undefined
			let balanceDone = false

			// ── netWorth recomputation ────────────────────────────────────────
			const recomputeNetWorth = () => {
				if (isStale() || !balanceDone) return
				const st = get()
				// Combine AlphaLend + Navi into a merged lending view for net worth
				const alphaLend = st.lendingSnapshot ?? EMPTY_LEND
				const navi = st.naviSnapshot ?? EMPTY_NAVI_SNAP
				const current = st.currentSnapshot ?? EMPTY_CURRENT_SNAP
				const suilend = st.suilendSnapshot ?? EMPTY_SUILEND_SNAP
				const scallop = st.scallopSnapshot ?? EMPTY_SCALLOP_SNAP
				const books = [alphaLend, navi, current, suilend, scallop]
				const hfs = books
					.map((b) => b.healthFactor)
					.filter((h): h is number => h != null && Number.isFinite(h))
				const mergedLending: LendingSnapshot = {
					...EMPTY_LEND,
					totalSuppliedUSD: books.reduce((s, b) => s + (b.totalSuppliedUSD || 0), 0),
					totalBorrowedUSD: books.reduce((s, b) => s + (b.totalBorrowedUSD || 0), 0),
					netValueUSD: books.reduce((s, b) => s + (b.netValueUSD || 0), 0),
					supplies: books.flatMap((b) => b.supplies),
					borrows: books.flatMap((b) => b.borrows),
					healthFactor: hfs.length ? Math.min(...hfs) : null,
					rewardsToClaim: books.flatMap((b) => b.rewardsToClaim),
					protocol: 'AlphaLend+Navi+Current+Suilend+Scallop',
				}
				set({
					netWorth: computeNetWorth(
						st.tokenBalances,
						st.openPositions,
						mergedLending,
						walletVisibleUSD,
					),
				})
			}

			// ── Protocol loading counter ──────────────────────────────────────
			// isLoadingPositions stays true until all protocol families have settled
			// (momentum, bluefin, cetus(+vaults), turbos, aftermath, unsupported/staking).
			let pendingProtocols = 6

			const onProtocolDone = () => {
				pendingProtocols--
				if (pendingProtocols === 0 && !isStale()) {
					set({
						isLoadingPositions: false,
						isRefreshing: false,
						positionsLastUpdated: Date.now(),
					})
					recomputeNetWorth()
				}
			}

			/** Replace one protocol's rows (refresh-safe; also works for first paint). */
			const upsertProtocolPositions = (
				protocol: OpenPosition['protocol'],
				positions: OpenPosition[],
			) => {
				if (isStale()) return
				set((st) => ({
					openPositions: [
						...st.openPositions.filter((p) => p.protocol !== protocol),
						...positions,
					],
				}))
				recomputeNetWorth()
			}

			// ── Apply enrichment results (events + merged fields) ─────────────
			type EnrichRow = { id: string; evs: PositionEvent[]; merged: Partial<OpenPosition> }
			const applyEnrichRows = (rows: EnrichRow[]) => {
				if (isStale() || !rows.length) return
				const byId = new Map(rows.map((r) => [r.id, r]))
				set((st) => {
					const newLoadingEvents = { ...st.loadingEvents }
					for (const id of byId.keys()) delete newLoadingEvents[id]
					return {
						openPositions: st.openPositions.map((p) => {
							const u = byId.get(p.id)
							return u ? { ...p, ...u.merged } : p
						}),
						positionEvents: {
							...st.positionEvents,
							...Object.fromEntries(rows.map((r) => [r.id, r.evs])),
						},
						loadingEvents: newLoadingEvents,
					}
				})
				recomputeNetWorth()
			}

			const applyOpenPatches = (patches: Array<{ id: string; merged: Partial<OpenPosition> }>) => {
				if (isStale() || !patches.length) return
				const byId = new Map(patches.map((p) => [p.id, p.merged]))
				set((st) => ({
					openPositions: st.openPositions.map((p) => {
						const u = byId.get(p.id)
						return u ? { ...p, ...u } : p
					}),
				}))
				recomputeNetWorth()
			}

			/** Mark positions as actively being enriched (shows loading indicator in table). */
			const markEnriching = (positions: OpenPosition[]) => {
				if (!positions.length || isStale()) return
				set((st) => ({
					loadingEvents: {
						...st.loadingEvents,
						...Object.fromEntries(positions.map((p) => [p.id, true as boolean])),
					},
				}))
			}

			// ── Balance ───────────────────────────────────────────────────────
			// Gate heavy protocol RPC until on-chain balances land (or timeout) to cut PublicNode 429s.
			let releaseBalanceGate: () => void = () => {}
			const balanceRpcGate = new Promise<void>((resolve) => {
				releaseBalanceGate = resolve
			})
			const openBalanceGate = () => {
				releaseBalanceGate()
				releaseBalanceGate = () => {}
			}
			void getWalletBalance(
				address,
				suiClient,
				(partial) => {
					// During refresh, skip streaming partials over an already-filled table
					// so rows don't blink empty mid-update.
					if (!isStale()) {
						if (!(keepExisting && get().tokenBalances.length > 0)) {
							set({ tokenBalances: partial })
						}
					}
					openBalanceGate()
				},
				priceOpts,
			).then(async (balance) => {
				openBalanceGate()
				if (isStale()) return
				try {
					const bucket = await classifyAllBalances(balance)
					walletVisibleUSD = sumVisibleWalletUSD(bucket)
				} catch { /* ignore */ }
				balanceDone = true
				if (!isStale()) {
					const ok = walletStatusOnSuccess(Date.now())
					set({
						tokenBalances: balance,
						balancesLastUpdated: ok.observedAtMs,
						isLoadingBalances: false,
						walletBalancesStatus: ok.status,
						walletBalancesError: null,
					})
					recomputeNetWorth()
				}
			}).catch((e) => {
				openBalanceGate()
				if (isStale()) return
				const msg = softRpcUserMessage(toMsg(e)) || toMsg(e)
				const hasPrev = get().tokenBalances.length > 0
				const prev = {
					status: get().walletBalancesStatus,
					error: get().walletBalancesError,
					observedAtMs: get().balancesLastUpdated,
				}
				const next = walletStatusOnFailure(msg, prev, hasPrev)
				balanceDone = true
				if (hasPrev) {
					console.warn('[balance] refresh failed, keeping previous rows:', msg)
					set({
						isLoadingBalances: false,
						walletBalancesStatus: next.status,
						walletBalancesError: next.error,
						balancesLastUpdated: next.observedAtMs,
						// Do not sticky-banner rate-limit noise when prior rows remain.
						lastLoadError: /429|rate limit|Too Many|too frequent/i.test(msg) ? null : msg,
					})
					recomputeNetWorth()
					return
				}
				set({
					isLoadingBalances: false,
					walletBalancesStatus: next.status,
					walletBalancesError: next.error,
					balancesLastUpdated: null,
					lastLoadError: msg,
				})
			})

			const afterBalanceRpc = <T>(fn: () => Promise<T>): Promise<T> =>
				Promise.race([
					balanceRpcGate,
					new Promise<void>((r) => setTimeout(r, 2500)),
				]).then(fn)

			// ── Lending (AlphaLend + Navi + Current + Suilend + Scallop) ─────
			let lendingDone = false
			let naviDone = false
			let currentDone = false
			let suilendDone = false
			let scallopDone = false
			const onLendingAllDone = () => {
				if (
					lendingDone &&
					naviDone &&
					currentDone &&
					suilendDone &&
					scallopDone &&
					!isStale()
				) {
					set({ isLoadingLending: false, lendingLastUpdated: Date.now() })
				}
			}
			void afterBalanceRpc(() =>
				getLendingPositions(address, { forceRefresh: priceOpts.forceRefreshPrices }),
			).then((lend) => {
				if (isStale()) return
				lendingDone = true
				set({ lendingSnapshot: lend, lendingError: null })
				recomputeNetWorth()
				onLendingAllDone()
			}).catch((e) => {
				if (!isStale()) {
					lendingDone = true
					const msg = softRpcUserMessage(toMsg(e))
					const prev = get().lendingSnapshot
					const keep =
						keepExisting &&
						prev != null &&
						(prev.supplies.length > 0 || prev.borrows.length > 0 || (prev.netValueUSD ?? 0) !== 0)
					if (keep) {
						console.warn('[AlphaLend] refresh failed, keeping previous snapshot:', msg)
						set({ lendingError: /429|rate limit|Too Many|too frequent/i.test(msg) ? null : msg })
					} else {
						set({ lendingSnapshot: EMPTY_LEND, lendingError: msg })
					}
					onLendingAllDone()
				}
			})
			void afterBalanceRpc(() =>
				getNaviPositions(address, { forceRefresh: priceOpts.forceRefreshPrices }),
			).then((snap) => {
				if (isStale()) return
				naviDone = true
				set({ naviSnapshot: snap })
				recomputeNetWorth()
				onLendingAllDone()
			}).catch((e) => {
				console.error('[Navi] getNaviPositions failed:', e)
				if (!isStale()) {
					naviDone = true
					const prev = get().naviSnapshot
					const keep =
						prev != null && (prev.supplies.length > 0 || prev.borrows.length > 0)
					set({ naviSnapshot: keep ? prev : EMPTY_NAVI_SNAP })
					onLendingAllDone()
				}
			})
			void afterBalanceRpc(() => getCurrentPositions(address)).then((snap) => {
				if (isStale()) return
				currentDone = true
				set({ currentSnapshot: snap })
				recomputeNetWorth()
				onLendingAllDone()
			}).catch((e) => {
				console.error('[Current] getCurrentPositions failed:', e)
				if (!isStale()) {
					currentDone = true
					const prev = get().currentSnapshot
					const keep =
						prev != null && (prev.supplies.length > 0 || prev.borrows.length > 0)
					set({ currentSnapshot: keep ? prev : EMPTY_CURRENT_SNAP })
					onLendingAllDone()
				}
			})
			void afterBalanceRpc(() => getSuilendPositions(address)).then((snap) => {
				if (isStale()) return
				suilendDone = true
				if (snap.incomplete || snap.error) {
					const prev = get().suilendSnapshot
					const keep =
						prev != null &&
						!prev.incomplete &&
						(prev.supplies.length > 0 || prev.borrows.length > 0)
					set({
						suilendSnapshot: keep
							? { ...prev, readStale: true, metricsLive: false, error: snap.error }
							: snap,
					})
				} else {
					set({ suilendSnapshot: snap })
				}
				recomputeNetWorth()
				onLendingAllDone()
			}).catch((e) => {
				console.error('[Suilend] getSuilendPositions failed:', e)
				if (!isStale()) {
					suilendDone = true
					const prev = get().suilendSnapshot
					const keep =
						prev != null && (prev.supplies.length > 0 || prev.borrows.length > 0)
					set({
						suilendSnapshot: keep
							? { ...prev, readStale: true, metricsLive: false }
							: { ...EMPTY_SUILEND_SNAP, incomplete: true, error: String(e) },
					})
					onLendingAllDone()
				}
			})
			void afterBalanceRpc(() => getScallopPositions(address)).then((snap) => {
				if (isStale()) return
				scallopDone = true
				if (snap.incomplete || snap.error) {
					const prev = get().scallopSnapshot
					const keep =
						prev != null &&
						!prev.incomplete &&
						(prev.supplies.length > 0 || prev.borrows.length > 0)
					set({
						scallopSnapshot: keep
							? { ...prev, readStale: true, metricsLive: false, error: snap.error }
							: snap,
					})
				} else {
					set({ scallopSnapshot: snap })
				}
				recomputeNetWorth()
				onLendingAllDone()
			}).catch((e) => {
				console.error('[Scallop] getScallopPositions failed:', e)
				if (!isStale()) {
					scallopDone = true
					const prev = get().scallopSnapshot
					const keep =
						prev != null && (prev.supplies.length > 0 || prev.borrows.length > 0)
					set({
						scallopSnapshot: keep
							? { ...prev, readStale: true, metricsLive: false }
							: { ...EMPTY_SCALLOP_SNAP, incomplete: true, error: String(e) },
					})
					onLendingAllDone()
				}
			})

			// ── Momentum ──────────────────────────────────────────────────────
			void afterBalanceRpc(() =>
				getMomentumPositions(address, { ...priceOpts, incremental: keepExisting }),
			).then((positions) => {
				upsertProtocolPositions('momentum', positions)
				runBfMmtEnrichment(positions)
				onProtocolDone()
			}).catch((e) => {
				if (!isStale()) set((st) => ({ positionsError: appendErr(st.positionsError, toMsg(e)) }))
				onProtocolDone()
			})

			// ── Bluefin ───────────────────────────────────────────────────────
			void afterBalanceRpc(() =>
				getBluefinSpotPositions(address, { ...priceOpts, incremental: keepExisting }),
			).then(async (positions) => {
				upsertProtocolPositions('bluefin', positions)
				if (positions.length > 0 && isBluefinLazyUnclaimedEnabled()) {
					try {
						const patches = await hydrateBluefinUnclaimedBatch(address, positions, {
							forceRefreshPrices: priceOpts.forceRefreshPrices,
						})
						applyOpenPatches(patches)
					} catch {
						/* unclaimed optional */
					}
				}
				if (isStale()) return
				const toEnrich = get().openPositions.filter(
					(p) => p.protocol === 'bluefin' && positions.some((x) => x.id === p.id),
				)
				runBfMmtEnrichment(toEnrich)
				onProtocolDone()
			}).catch((e) => {
				if (!isStale()) set((st) => ({ positionsError: appendErr(st.positionsError, toMsg(e)) }))
				onProtocolDone()
			})

			// ── Cetus (CLMM + DLMM) ────────────────────────────────────────────
			void afterBalanceRpc(async () => {
				let clmm: OpenPosition[] = []
				try {
					const [clmmRows, dlmmRows] = await Promise.all([
						getCetusPositions(address, { ...priceOpts, incremental: keepExisting }),
						getCetusDlmmPositions(address, { forceRefreshPrices: priceOpts.forceRefreshPrices }).catch(
							(e) => {
								console.warn('[cetus-dlmm]', e)
								return [] as OpenPosition[]
							},
						),
					])
					clmm = [...clmmRows, ...dlmmRows]
				} catch (e) {
					if (!isStale()) set((st) => ({ positionsError: appendErr(st.positionsError, toMsg(e)) }))
				}
				const vaults: OpenPosition[] = []
				let cetusVaultOk = false
				let haedalVaultOk = false
				let lendingVaultOk = false
				let currentMultiplyOk = false
				let currentEarnOk = false
				const vaultErrors: string[] = []
				// Sequential vault fetches — parallel DF scans compete for the same public RPC (429).
				try {
					const cetusV = await getCetusVaultPositions(address, {
						...priceOpts,
						incremental: keepExisting,
					})
					vaults.push(...cetusV)
					cetusVaultOk = true
				} catch (e) {
					console.warn('[cetus-vaults]', e)
					vaultErrors.push(`Cetus vaults: ${toMsg(e)}`)
				}
				try {
					const haedalV = await getHaedalVaultPositions(address, {
						...priceOpts,
						incremental: keepExisting,
					})
					vaults.push(...haedalV)
					haedalVaultOk = true
				} catch (e) {
					console.warn('[haedal-vaults]', e)
					vaultErrors.push(`Haedal vaults: ${toMsg(e)}`)
				}
				try {
					const lendingV = await getHaedalLendingVaultPositions(address, {
						forceRefreshPrices: priceOpts.forceRefreshPrices,
					})
					vaults.push(...lendingV)
					lendingVaultOk = true
				} catch (e) {
					console.warn('[haedal-lending-vaults]', e)
					vaultErrors.push(`Haedal lending vaults: ${toMsg(e)}`)
				}
				try {
					const multiplyV = await getCurrentMultiplyVaultPositions(address, {
						forceRefreshPrices: priceOpts.forceRefreshPrices,
					})
					vaults.push(...multiplyV)
					currentMultiplyOk = true
				} catch (e) {
					console.warn('[current-multiply]', e)
					vaultErrors.push(`Current Multiply: ${toMsg(e)}`)
				}
				try {
					vaults.push(...(await getCurrentEarnVaultPositions(address)))
					currentEarnOk = true
				} catch (e) {
					console.warn('[current-earn]', e)
					vaultErrors.push(`Current Earn: ${toMsg(e)}`)
				}
				// Keep previous vault rows when one provider 429s mid-refresh (avoid wipe).
				if (
					keepExisting &&
					(!cetusVaultOk || !haedalVaultOk || !lendingVaultOk || !currentMultiplyOk || !currentEarnOk)
				) {
					const prevVaults = get().openPositions.filter((p) => p.cetusVault != null)
					for (const p of prevVaults) {
						const provider = p.cetusVault?.provider
						const lending = p.cetusVault?.feeLabel === 'Lending'
						const multiply = p.cetusVault?.feeLabel === 'Multiply'
						if (lending) {
							if (lendingVaultOk) continue
						} else if (multiply) {
							if (currentMultiplyOk) continue
						} else if (p.currentEarn) {
							if (currentEarnOk) continue
						} else if (provider === 'Haedal') {
							if (haedalVaultOk) continue
						} else if (cetusVaultOk) {
							continue
						}
						if (vaults.some((v) => v.id === p.id)) continue
						vaults.push(p)
					}
				}
				if (vaultErrors.length && !isStale()) {
					const onlyRateLimit = vaultErrors.every((m) =>
						/429|rate limit|Too Many|too frequent/i.test(m),
					)
					// Sticky red LP error for transient 429 is noise when rows are kept.
					if (!(keepExisting && onlyRateLimit && vaults.some((v) => v.cetusVault))) {
						set((st) => ({
							positionsError: appendErr(st.positionsError, vaultErrors.join(' · ')),
						}))
					}
				}
				upsertProtocolPositions('cetus', [...clmm, ...vaults])
				// CLMM + DLMM: Sender scan parses both (DLMM uses position_id / total_amount_*).
				if (clmm.length > 0) {
					markEnriching(clmm)
					void (async () => {
						try {
							const server = await serverOpenPromise
							await seedCursorPromise
							const seed = server ? serverHistoryToEventsMap(server.positions) : undefined
							const rows = await enrichAllCetusOpenPositions(address, clmm, {
								seedEventsByPositionId: seed,
							})
							applyEnrichRows(rows)
						} catch {
							set((st) => {
								const upd = { ...st.loadingEvents }
								for (const p of clmm) delete upd[p.id]
								return { loadingEvents: upd }
							})
						}
					})()
				}
				if (vaults.length > 0) {
					const haedalVaults = vaults.filter((p) => p.cetusVault?.provider === 'Haedal')
					const skipEnrichVaults = vaults.filter((p) => p.cetusVault?.provider !== 'Haedal')
					// Current Multiply / Cetus Earn without Haedal history: clear loading immediately.
					if (skipEnrichVaults.length) {
						set((st) => {
							const upd = { ...st.loadingEvents }
							for (const p of skipEnrichVaults) delete upd[p.id]
							return { loadingEvents: upd }
						})
					}
					if (haedalVaults.length > 0) {
						markEnriching(haedalVaults)
						void (async () => {
							try {
								const rows = await enrichHaedalVaultPositions(address, haedalVaults)
								applyEnrichRows(rows)
								// Rows may be empty; always clear Haedal loading flags.
								set((st) => {
									const upd = { ...st.loadingEvents }
									for (const p of haedalVaults) delete upd[p.id]
									return { loadingEvents: upd }
								})
							} catch {
								set((st) => {
									const upd = { ...st.loadingEvents }
									for (const p of haedalVaults) delete upd[p.id]
									return { loadingEvents: upd }
								})
							}
						})()
					}
				}
				onProtocolDone()
			}).catch((e) => {
				if (!isStale()) set((st) => ({ positionsError: appendErr(st.positionsError, toMsg(e)) }))
				onProtocolDone()
			})

			// ── Turbos ────────────────────────────────────────────────────────
			void afterBalanceRpc(() => getTurbosPositions(address, { incremental: keepExisting })).then(
				(positions) => {
				upsertProtocolPositions('turbos', positions)
				if (positions.length > 0) {
					markEnriching(positions)
					void mapPool(positions, TURBOS_ENRICH_CONCURRENCY, async (p) => {
						const server = await serverOpenPromise
						const seeded = server ? (serverHistoryToEventsMap(server.positions)[p.id] ?? []) : []
						const since = server ? positionDeltaSince(server.positions, p.id) : undefined
						const origDecA = p.turbosOriginalDecimalsA ?? p.tokenADecimals
						const origDecB = p.turbosOriginalDecimalsB ?? p.tokenBDecimals
						const scan = await scanTurbosPositionEvents(
							address,
							p.id,
							p.turbosPositionObjectId ?? '',
							origDecA,
							origDecB,
							since,
						)
						let evs = scan.events
						if (p.turbosSwapped) {
							evs = evs.map((e) => ({
								...e,
								tokenAAmount: e.tokenBAmount,
								tokenBAmount: e.tokenAAmount,
								feeAmountA: e.feeAmountB,
								feeAmountB: e.feeAmountA,
								priceA_USD: e.priceB_USD,
								priceB_USD: e.priceA_USD,
								valueUsdA: e.valueUsdB,
								valueUsdB: e.valueUsdA,
								quoteAsOfUnixSecA: e.quoteAsOfUnixSecB,
								quoteAsOfUnixSecB: e.quoteAsOfUnixSecA,
							}))
						}
						evs = mergeLpHistoryEvents(seeded, evs)
						const enriched = await enrichBluefinOpenPositionWithEvents(p, evs, scan.partial)
						return { id: p.id, evs: enriched.events, merged: enriched.merged }
					})
						.then((rows) => {
							applyEnrichRows(rows)
						})
						.catch(() => {
							set((st) => {
								const upd = { ...st.loadingEvents }
								for (const p of positions) delete upd[p.id]
								return { loadingEvents: upd }
							})
						})
				}
				onProtocolDone()
			},
			).catch((e) => {
				if (!isStale()) set((st) => ({ positionsError: appendErr(st.positionsError, toMsg(e)) }))
				onProtocolDone()
			})

			// ── Aftermath Farms ───────────────────────────────────────────────
			void afterBalanceRpc(() => getAftermathFarmsPositions(address)).then((positions) => {
				upsertProtocolPositions('aftermath', positions)
				onProtocolDone()
			}).catch((e) => {
				if (!isStale()) set((st) => ({ positionsError: appendErr(st.positionsError, toMsg(e)) }))
				onProtocolDone()
			})

			// ── Unsupported / staking inventory ───────────────────────────────
			void afterBalanceRpc(() => scanUnsupportedInventory(address)).then((scan) => {
				if (isStale()) return
				set((st) => ({
					openPositions: [
						...st.openPositions.filter(
							(p) => p.protocol !== 'unsupported' && p.protocol !== 'staking',
						),
						...scan.positions,
						...scan.staking,
					],
					lpInventoryIncomplete: scan.incomplete,
					lpInventoryIncompleteReason: scan.reason ?? null,
				}))
				recomputeNetWorth()
				onProtocolDone()
			}).catch((e) => {
				if (!isStale()) {
					set({
						lpInventoryIncomplete: true,
						lpInventoryIncompleteReason: toMsg(e),
						positionsError: appendErr(get().positionsError, toMsg(e)),
					})
				}
				onProtocolDone()
			})

			// Prefetch closed: Force rescan rebuilds. Ordinary Refresh keeps the list
			// and appends positions closed after the last snapshot.
			queueMicrotask(() => {
				if (skipServerLp) {
					void get().loadClosedPositions(address, { forceRefresh: true })
					return
				}
				if (
					keepExisting &&
					_closedPositionsAddress === address &&
					get().closedPositions.length > 0
				) {
					if (priceOpts.forceRefreshPrices) {
						void (async () => {
							try {
								await getEnrichSession()
								if (isStale()) return
								await get().loadClosedPositions(address, { reconcileOnly: true })
							} catch (e) {
								 
								console.warn('[loadAll] closed reconcile failed', e)
							}
						})()
					}
					return
				}
				// Lazy Closed: tab / IDB hydrate on demand (no loadAll RPC).
				if (isLpLazyClosedEnabled()) return
				void get().loadClosedPositions(address)
			})
		}),

	loadClosedPositions: async (address, options) => {
		if (!shouldApplyPortfolioLoad(get, address)) return

		const forceRefresh = options?.forceRefresh === true
		const reconcileOnly = options?.reconcileOnly === true

		// Append closes that happened after the in-memory list was built.
		// Does not wipe Closed or the IDB snapshot (that path is Force rescan).
		if (reconcileOnly && !forceRefresh) {
			if (_closedPositionsAddress !== address || get().closedPositions.length === 0) return
			const myClosedGen = ++_closedLoadGen
			const isStaleClosed = () =>
				myClosedGen !== _closedLoadGen || !shouldApplyPortfolioLoad(get, address)
			// The server scans closes every 15 min; its list also carries corrected older rows.
			if (options?.source === 'server' && (await applyServerClosed(address, isStaleClosed))) return
			try {
				invalidateCetusEventCache(address)
				await ensureLpWalletScanSession(address, {
					forceRefresh: options?.refreshScan === true,
				})
				if (isStaleClosed()) return
				const knownIds = new Set(get().closedPositions.map((p) => p.id.toLowerCase()))
				const live = await fetchClosedFromAdapters(address)
				if (isStaleClosed()) return
				if (live.incomplete) {
					set((st) => ({ closedScanReason: st.closedScanReason ?? live.reason ?? 'closed_scan_incomplete' }))
				}
				const fresh = live.positions.filter((p) => !knownIds.has(p.id.toLowerCase()))
				if (fresh.length === 0) return
				const added = await getClosedPositions(address, {
					prefetched: fresh,
					prefetchedIncomplete: live.incomplete,
					prefetchedReason: live.reason,
				})
				if (isStaleClosed()) return
				if (added.incomplete) {
					set((st) => ({ closedScanReason: st.closedScanReason ?? added.reason ?? 'closed_scan_incomplete' }))
				}
				const current = get().closedPositions
				const keptEvents: Record<string, PositionEvent[]> = {}
				for (const p of current) {
					const ev = (p.events?.length ? p.events : get().positionEvents[p.id]) ?? []
					if (ev.length > 0) keptEvents[p.id] = ev
				}
				const merged = mergeNewClosed(current, added.positions)
				const eventsMap = { ...keptEvents, ...eventsFromClosed(added.positions) }
				_closedPositionsAddress = address
				set((st) => ({
					closedPositions: merged,
					positionEvents: { ...st.positionEvents, ...eventsMap },
				}))
				void saveClosedPositionsSnapshot(address, merged, eventsMap)
			} catch (e) {
				 
				console.warn('[loadClosedPositions] reconcile failed', e)
			}
			return
		}

		const myClosedGen = ++_closedLoadGen
		const isStaleClosed = () =>
			myClosedGen !== _closedLoadGen || !shouldApplyPortfolioLoad(get, address)

		// (1) Soft path: already warm in this session for this wallet.
		if (
			!forceRefresh &&
			_closedPositionsAddress === address &&
			get().closedPositions.length > 0
		) {
			set({ isLoadingClosed: false, closedCountPending: false })
			return
		}

		const applyClosed = (
			closed: ClosedPosition[],
			eventsMap: Record<string, PositionEvent[]>,
			persist: boolean,
		) => {
			if (isStaleClosed()) return
			_closedPositionsAddress = address
			set((st) => ({
				closedPositions: closed,
				isLoadingClosed: false,
				closedCountPending: false,
				positionEvents: { ...st.positionEvents, ...eventsMap },
			}))
			if (persist) {
				void saveClosedPositionsSnapshot(address, closed, eventsMap)
			}
		}

		set({ isLoadingClosed: true, closedCountPending: false })

		try {
			if (forceRefresh) {
				invalidateAllAdapterCaches(address)
				void clearClosedPositionsSnapshot(address)
			}

			// (2) IDB hydrate — instant paint after F5 / new tab session.
			if (!forceRefresh) {
				const snap = await loadClosedPositionsSnapshot(address)
				if (isStaleClosed()) return
				if (snap && snap.positions.length > 0) {
					applyClosed(snap.positions, snap.eventsById ?? {}, false)
					// The Closed screen then reconciles with the server list (see useClosedPositionsLoader).
					return
				}

				if (await applyServerClosed(address, isStaleClosed)) return
			}

			await ensureLpWalletScanSession(address, { forceRefresh })
			const closed = await getClosedPositions(address)
			if (isStaleClosed()) return
			if (closed.incomplete) {
				set((st) => ({ closedScanReason: st.closedScanReason ?? closed.reason ?? 'closed_scan_incomplete' }))
			}
			const closedEventsMap = eventsFromClosed(closed.positions)
			applyClosed(closed.positions, closedEventsMap, true)
		} catch (e) {
			if (!isStaleClosed()) {
				set({
					isLoadingClosed: false,
					closedCountPending: false,
				})
			}
			 
			console.error('[loadClosedPositions] failed', e)
		}
	},
}))

/** Closed rows from the server's history sync. False: it has none for this wallet or cannot be reached. */
async function applyServerClosed(address: string, isStale: () => boolean): Promise<boolean> {
	const server = await fetchServerLpHistory(address, 'closed').catch(() => null)
	if (isStale()) return true
	if (!server || server.positions.length === 0) return false
	const rows = serverHistoryToClosedPositions(server.positions)
	const events = serverHistoryToEventsMap(server.positions)
	// Every row the server has an answer for, also the ones it does not list (a strategy vault's position).
	const known = new Set(server.positions.map((p) => p.positionId.toLowerCase()))
	// Closed minutes ago in this browser and not in the server's list yet.
	const cur = _closedPositionsAddress === address ? useAppStore.getState().closedPositions : []
	const localOnly = cur.filter((p) => !known.has(p.id.toLowerCase()))
	const merged = [...rows, ...localOnly].sort((a, b) => (b.closedAt ?? 0) - (a.closedAt ?? 0))
	const all = { ...eventsFromClosed(localOnly), ...events }
	_closedPositionsAddress = address
	useAppStore.setState((st) => ({
		closedPositions: merged,
		isLoadingClosed: false,
		closedCountPending: false,
		closedScanReason: null,
		positionEvents: { ...st.positionEvents, ...all },
	}))
	void saveClosedPositionsSnapshot(address, merged, all)
	return true
}

/** Positions whose history was looked for on chain, so a poll does not repeat a scan that found nothing. */
const _historyTriedAt = new Map<string, number>()
const HISTORY_RETRY_MS = 15 * 60_000
const WORKER_CYCLE_MS = 60_000

/** Show the worker's state. Keeps newer rows when this browser scanned the chain after the worker did. */
function applyServerState(address: string, state: PortfolioStateSnapshot): void {
	const cur = useAppStore.getState()
	const done = {
		isLoadingBalances: false,
		isLoadingPositions: false,
		isLoadingLending: false,
		isRefreshing: false,
	}
	const sameWallet = _openPositionsAddress === address
	const shownAt = sameWallet && cur.netWorth != null ? cur.positionsLastUpdated : null
	// The worker stamps its state when a cycle ends. After a live read (often right after a transaction)
	// wait for a cycle that also began later, or the old position would come back for a minute.
	const lead = cur.portfolioSource === 'live' ? WORKER_CYCLE_MS : 0
	if (shownAt != null && (state.positionsLastUpdated ?? 0) <= shownAt + lead) {
		// Rows restored from the local cache start as "stale"; they are as new as the server's.
		useAppStore.setState({
			...done,
			portfolioSource: cur.portfolioSource ?? 'server',
			...(cur.walletBalancesError ? {} : { walletBalancesStatus: 'ok' as WalletBalancesStatus }),
		})
		if (cur.portfolioSource !== 'live') void fillMissingHistory(address, positionsMissingHistory(cur.openPositions))
		return
	}
	// Results of an older background enrichment must not land on top of this state.
	_portfolioLoadGen++
	const { positions, events } = mergeServerPositions({
		server: state.openPositions,
		serverEvents: state.eventsById ?? {},
		local: sameWallet ? cur.openPositions : [],
		localEvents: sameWallet ? cur.positionEvents : {},
	})
	if (!sameWallet) _closedPositionsAddress = null
	_openPositionsAddress = address
	useAppStore.setState((st) => ({
		...done,
		portfolioSource: 'server' as const,
		tokenBalances: state.tokenBalances,
		balancesLastUpdated: state.balancesLastUpdated,
		walletBalancesStatus: 'ok' as WalletBalancesStatus,
		walletBalancesError: null,
		openPositions: positions,
		positionsLastUpdated: state.positionsLastUpdated,
		positionsError: null,
		lendingSnapshot: state.lendingSnapshot,
		naviSnapshot: state.naviSnapshot,
		currentSnapshot: state.currentSnapshot,
		suilendSnapshot: state.suilendSnapshot,
		scallopSnapshot: state.scallopSnapshot,
		lendingLastUpdated: state.lendingLastUpdated,
		lendingError: null,
		lastLoadError: null,
		netWorth: state.netWorth,
		lpInventoryIncomplete: state.lpInventoryIncomplete,
		lpInventoryIncompleteReason: state.lpInventoryIncompleteReason,
		loadingEvents: {},
		positionEvents: { ...(sameWallet ? st.positionEvents : {}), ...events },
		...(sameWallet ? {} : { closedPositions: [] as ClosedPosition[], isLoadingClosed: false, closedCountPending: true }),
	}))
	void fillMissingHistory(address, positionsMissingHistory(positions))
}

/** A position opened minutes ago is not in the stored history yet: read its events from the chain, once. */
async function fillMissingHistory(address: string, missing: OpenPosition[]): Promise<void> {
	const now = Date.now()
	const todo = missing.filter(
		(p) => ['cetus', 'bluefin', 'momentum'].includes(p.protocol) && now - (_historyTriedAt.get(p.id) ?? 0) > HISTORY_RETRY_MS,
	)
	if (todo.length === 0) return
	for (const p of todo) _historyTriedAt.set(p.id, now)
	const mark = (on: boolean) =>
		useAppStore.setState((st) => {
			const next = { ...st.loadingEvents }
			for (const p of todo) {
				if (on) next[p.id] = true
				else delete next[p.id]
			}
			return { loadingEvents: next }
		})
	mark(true)
	try {
		const rows = await readNewPositionHistory(address, todo)
		if (_openPositionsAddress !== address) return
		const byId = new Map(rows.map((r) => [r.id, r]))
		useAppStore.setState((st) => ({
			openPositions: st.openPositions.map((p) => ({ ...p, ...(byId.get(p.id)?.merged ?? {}) })),
			positionEvents: { ...st.positionEvents, ...Object.fromEntries(rows.map((r) => [r.id, r.events])) },
		}))
	} catch (e) {
		console.warn('[history] chain read for new positions failed', e)
	} finally {
		mark(false)
	}
}

/**
 * Instant open: paint the last saved portfolio state for this wallet before the
 * network answers. Only applies to an empty store; loadAll() then sees
 * `_openPositionsAddress === address` and revalidates while keeping rows on screen.
 */
export async function hydratePortfolioFromCache(address: string): Promise<boolean> {
	const st = useAppStore.getState()
	const hasData =
		st.openPositions.length > 0 || st.tokenBalances.length > 0 || st.netWorth != null
	if (hasData || _openPositionsAddress === address) return false
	// Local cache first (has Bluefin/Cetus enrichment); else the server worker's last state (new device).
	const snap = (await loadPortfolioState(address)) ?? (await fetchSharedServerState(address))
	if (!snap) return false
	// A load may have started / filled the store while IDB was reading.
	const cur = useAppStore.getState()
	if (cur.openPositions.length > 0 || cur.tokenBalances.length > 0 || cur.netWorth != null) {
		return false
	}
	if (_openPositionsAddress != null && _openPositionsAddress !== address) return false
	_openPositionsAddress = address
	useAppStore.setState({
		tokenBalances: snap.tokenBalances,
		balancesLastUpdated: snap.balancesLastUpdated,
		walletBalancesStatus: 'stale' as WalletBalancesStatus,
		openPositions: snap.openPositions,
		positionsLastUpdated: snap.positionsLastUpdated,
		lendingSnapshot: snap.lendingSnapshot,
		naviSnapshot: snap.naviSnapshot,
		currentSnapshot: snap.currentSnapshot,
		suilendSnapshot: snap.suilendSnapshot,
		scallopSnapshot: snap.scallopSnapshot,
		lendingLastUpdated: snap.lendingLastUpdated,
		netWorth: snap.netWorth,
		lpInventoryIncomplete: snap.lpInventoryIncomplete,
		lpInventoryIncompleteReason: snap.lpInventoryIncompleteReason,
		positionEvents: snap.eventsById ?? {},
	})
	return true
}

let _persistTimer: ReturnType<typeof setTimeout> | null = null

/** Save the settled state (debounced) so the next open can paint it instantly. */
function startPortfolioStatePersistence(): void {
	if (typeof window === 'undefined') return
	useAppStore.subscribe((st) => {
		if (st.isLoadingPositions || st.isLoadingLending || st.isLoadingBalances) return
		if (!_openPositionsAddress || st.positionsLastUpdated == null || st.netWorth == null) return
		if (_persistTimer != null) clearTimeout(_persistTimer)
		_persistTimer = setTimeout(() => {
			_persistTimer = null
			const s = useAppStore.getState()
			if (s.isLoadingPositions || s.isLoadingLending || s.isLoadingBalances) return
			if (!_openPositionsAddress || s.netWorth == null) return
			void savePortfolioState(_openPositionsAddress, {
				tokenBalances: s.tokenBalances,
				balancesLastUpdated: s.balancesLastUpdated,
				openPositions: s.openPositions,
				positionsLastUpdated: s.positionsLastUpdated,
				lendingSnapshot: s.lendingSnapshot,
				naviSnapshot: s.naviSnapshot,
				currentSnapshot: s.currentSnapshot,
				suilendSnapshot: s.suilendSnapshot,
				scallopSnapshot: s.scallopSnapshot,
				lendingLastUpdated: s.lendingLastUpdated,
				netWorth: s.netWorth,
				lpInventoryIncomplete: s.lpInventoryIncomplete,
				lpInventoryIncompleteReason: s.lpInventoryIncompleteReason,
				eventsById: Object.fromEntries(
					s.openPositions.flatMap((p) => (s.positionEvents[p.id]?.length ? [[p.id, s.positionEvents[p.id]!]] : [])),
				),
			})
		}, 1500)
	})
}
startPortfolioStatePersistence()
