/**
 * Background overview worker for mobile Home.
 * Run: npm run worker (vite-node). Writes `_local/overview-cache.json`.
 * Read-only: never signs. On the server it also keeps the Autopilot bot on the deployed code.
 */
import {
	overviewCachePath,
	readOverviewCache,
	writeOverviewCache,
} from '../src/services/server/overviewCache.ts'
import {
	portfolioStateCachePath,
	portfolioStateSkipReason,
	readPortfolioStateCache,
	writePortfolioStateCache,
	buildPortfolioState,
} from '../src/services/server/portfolioStateServer.ts'
import {
	alertConfigFromEnv,
	alertStatePath,
	commitAlertState,
	evaluateAlerts,
	evaluatePriceMoves,
	readAlertState,
	sendTelegram,
	telegramConfigured,
	writeAlertState,
} from '../src/services/server/alerts.ts'
import {
	appendSample,
	buildEarningsSample,
	earningsLogPath,
	readEarningsLog,
	writeEarningsLog,
} from '../src/services/server/earningsLog.ts'
import {
	buildDailyRows,
	earningsDailyPath,
	mergeDailyRows,
	readEarningsDaily,
	writeEarningsDaily,
} from '../src/services/server/earningsDaily.ts'
import { buildMorningBrief, buildWeeklyBrief, kyivParts, shouldSendBrief, shouldSendWeekly } from '../src/services/server/morningBrief.ts'
import { createStoredHistory } from '../src/services/server/storedHistory.ts'
import { getLpHistoryForWallet } from '../api/_lib/supabaseLpHistory.ts'
import { isSupabaseConfigured } from '../api/_lib/supabaseAdmin.ts'
import { autopilotSyncPath, syncAutopilot } from '../src/services/server/autopilotSync.ts'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { buildWalletOverview } from '../src/services/server/buildWalletOverview.ts'
import { resolveWorkerAddresses } from '../src/services/server/overviewWallets.ts'
import { OVERVIEW_MIN_CYCLE_MS } from '../src/services/server/overviewTypes.ts'
import { hydrateViteServerEnv } from '../vite-server-env.ts'

hydrateViteServerEnv('production')

// Background reads (SWR refresh, SDK internals) must never take the whole server down.
process.on('unhandledRejection', (reason) => {
	console.error('[unhandledRejection]', reason instanceof Error ? reason.message : reason)
})
process.on('uncaughtException', (err) => {
	console.error('[uncaughtException]', err instanceof Error ? err.stack ?? err.message : err)
})


const cacheFile = overviewCachePath()
const stateFile = portfolioStateCachePath()
const alertFile = alertStatePath(cacheFile)
const earningsFile = earningsLogPath(cacheFile)
const dailyFile = earningsDailyPath(earningsFile)
const briefFile = cacheFile.replace(/overview-cache\.json$/, 'brief-state.json')
const alertCfg = alertConfigFromEnv()
if (telegramConfigured()) console.log(`[worker] telegram alerts on (HF<${alertCfg.hfWarn} warn, <${alertCfg.hfCrit} crit, OOR>${alertCfg.oorMinutes}m)`)

/** Deposits, claims and PnL from the stored LP history (the 15-min sync), without a chain scan. */
const withStoredHistory = createStoredHistory(async (wallet) =>
	isSupabaseConfigured() ? await getLpHistoryForWallet(wallet, 'open') : [],
)

/** LP earnings log (every ~15 min) + 07:00 Kyiv brief. Best effort; skipped on partial loads. */
async function runEarningsAndBrief(wallet, overview, loaded) {
	if (!loaded || loaded.full.incomplete || overview.incomplete) return
	try {
		const now = Date.now()
		const log = readEarningsLog(earningsFile)
		const raw = loaded.full.raw
		const sample = buildEarningsSample(overview, loaded.positions, now, raw ? { alphalend: raw.lending, navi: raw.navi, current: raw.current, suilend: raw.suilend, scallop: raw.scallop } : undefined)
		if (appendSample(log, wallet, sample)) {
			writeEarningsLog(earningsFile, log)
			// Persist the per-day series so history outlives the log's 35-day window.
			const daily = readEarningsDaily(dailyFile)
			daily.wallets[wallet] = mergeDailyRows(daily.wallets[wallet] ?? [], buildDailyRows(log.wallets[wallet] ?? []))
			writeEarningsDaily(dailyFile, daily)
		}
		if (!telegramConfigured()) return
		let sent = {}
		try {
			if (existsSync(briefFile)) sent = JSON.parse(readFileSync(briefFile, 'utf8')) ?? {}
		} catch {
			sent = {}
		}
		const list = log.wallets[wallet] ?? []
		if (shouldSendBrief(now, sent[wallet] ?? null)) {
			const text = buildMorningBrief({ now, walletShort: short(wallet), list, riskRows: overview.riskRows })
			if (text && (await sendTelegram(text))) {
				sent[wallet] = kyivParts(now).date
				writeFileSync(briefFile, JSON.stringify(sent), 'utf8')
				console.log(`[worker] ${short(wallet)} morning brief sent`)
			}
		}
		// Weekly report: Monday morning, only after the daily one went out today.
		const weeklyKey = `${wallet}:weekly`
		if (sent[wallet] === kyivParts(now).date && shouldSendWeekly(now, sent[weeklyKey] ?? null)) {
			const text = buildWeeklyBrief({ now, walletShort: short(wallet), list })
			if (text && (await sendTelegram(text))) {
				sent[weeklyKey] = kyivParts(now).date
				writeFileSync(briefFile, JSON.stringify(sent), 'utf8')
				console.log(`[worker] ${short(wallet)} weekly brief sent`)
			}
		}
	} catch (e) {
		console.error('[worker] earnings/brief failed:', e instanceof Error ? e.message : e)
	}
}

/** Telegram alerts: best effort, never blocks or fails a refresh. Skipped on partial loads. */
async function runAlerts(wallet, overview, loaded) {
	if (!telegramConfigured() || !loaded || loaded.full.incomplete || overview.incomplete) return
	try {
		const now = Date.now()
		let state = readAlertState(alertFile)
		if (!state.introSentAt) {
			const ok = await sendTelegram('✅ <b>SuiLP alerts connected</b>\nHealth Factor and LP out-of-range alerts are on.')
			if (ok) state = { ...state, introSentAt: now }
		}
		const pm = evaluatePriceMoves({ tokens: loaded.full.raw?.tokenBalances ?? [], prev: state.price, now, cfg: alertCfg })
		state = { ...state, price: pm.price }
		const ev = evaluateAlerts({ walletShort: short(wallet), riskRows: overview.riskRows, positions: loaded.positions, prev: state, now, cfg: alertCfg })
		let delivered = true
		for (const m of [...ev.messages, ...pm.messages]) delivered = (await sendTelegram(m)) && delivered
		// Persist only when everything went out (or nothing to send); otherwise retry next cycle.
		if (delivered) writeAlertState(alertFile, commitAlertState(ev, now))
		else if (state.introSentAt !== readAlertState(alertFile).introSentAt) writeAlertState(alertFile, state)
	} catch (e) {
		console.error('[worker] alerts failed:', e instanceof Error ? e.message : e)
	}
}
const minCycleMs = Math.max(
	OVERVIEW_MIN_CYCLE_MS,
	Number(process.env.WORKER_INTERVAL_MS) || 90_000,
)

/** @type {Set<string>} */
const inFlight = new Set()
let backoffMs = 0

function short(addr) {
	return `${addr.slice(0, 8)}…${addr.slice(-4)}`
}

function isRateLimitError(e) {
	const msg = e instanceof Error ? e.message : String(e)
	return /\b429\b|rate.?limit|too many requests/i.test(msg)
}

async function refreshWallet(wallet, cache) {
	if (inFlight.has(wallet)) {
		console.log(`[worker] skip ${short(wallet)} already in flight`)
		return
	}
	inFlight.add(wallet)
	try {
		const previous = cache.wallets[wallet] ?? null
		let loaded = null
		const overview = await buildWalletOverview(wallet, previous, Date.now(), (l) => {
			loaded = l
		})
		if (loaded) {
			try {
				loaded = { ...loaded, ...(await withStoredHistory(wallet, loaded.positions)) }
			} catch (e) {
				console.error('[worker] stored history failed:', e instanceof Error ? e.message : e)
			}
			// Full-state persistence is best effort: it must never block the overview update.
			try {
				const stateCache = readPortfolioStateCache(stateFile)
				// Incomplete loads never overwrite a saved state, but do seed one when none exists.
				const state = buildPortfolioState(wallet, loaded, Date.now(), !stateCache.wallets[wallet.toLowerCase()])
				if (!state) {
					console.log(`[worker] ${short(wallet)} portfolio-state skipped: ${portfolioStateSkipReason(loaded.full)}`)
				} else {
					stateCache.wallets[wallet] = state
					stateCache.updatedAt = Date.now()
					writePortfolioStateCache(stateFile, stateCache)
				}
			} catch (e) {
				console.error('[worker] portfolio-state write failed:', e instanceof Error ? e.message : e)
			}
		}
		await runAlerts(wallet, overview, loaded)
		await runEarningsAndBrief(wallet, overview, loaded)
		cache.wallets[wallet] = overview
		cache.updatedAt = Date.now()
		writeOverviewCache(cacheFile, cache)
		console.log(
			`[worker] ${short(wallet)} net=$${overview.net.toFixed(2)} ` +
				`lp=$${overview.lpUSD.toFixed(2)} lend=$${overview.lendingNetUSD.toFixed(2)} ` +
				`partial=[${overview.partial.join(',')}]`,
		)
		backoffMs = 0
	} catch (e) {
		console.error(`[worker] ${short(wallet)} failed:`, e instanceof Error ? e.message : e)
		if (isRateLimitError(e)) {
			backoffMs = backoffMs === 0 ? 30_000 : Math.min(backoffMs * 2, 15 * 60_000)
			console.warn(`[worker] 429 backoff ${backoffMs}ms`)
		}
	} finally {
		inFlight.delete(wallet)
	}
}

async function cycle() {
	const addresses = resolveWorkerAddresses()
	if (addresses.length === 0) {
		console.warn('[worker] no addresses (set WORKER_ADDRESSES or nicknames file)')
		return
	}
	const cache = readOverviewCache(cacheFile)
	console.log(`[worker] cycle ${addresses.length} wallet(s) → ${cacheFile}`)
	for (const wallet of addresses) {
		await refreshWallet(wallet, cache)
		if (backoffMs > 0) {
			await new Promise((r) => setTimeout(r, backoffMs))
		}
	}
}

const BOT_SYNC_EVERY_MS = 30 * 60_000

/** Server only (systemd sets INVOCATION_ID): a local dev run must not rebuild or stop anything. */
async function keepBotInSync() {
	if (!process.env.INVOCATION_ID) return
	const root = path.dirname(path.dirname(cacheFile))
	for (;;) {
		const s = await syncAutopilot(root, autopilotSyncPath(cacheFile))
		console.log(`[worker] autopilot sync: ${s.action}${s.error ? ` — ${s.error}` : ''}`)
		await new Promise((r) => setTimeout(r, BOT_SYNC_EVERY_MS))
	}
}

async function main() {
	const once = process.env.WORKER_ONCE === '1' || process.env.WORKER_ONCE === 'true'
	console.log(`[worker] start interval=${minCycleMs}ms cache=${cacheFile}${once ? ' (once)' : ''}`)
	if (!once) void keepBotInSync().catch((e) => console.error('[worker] autopilot sync:', e instanceof Error ? e.message : e))
	for (;;) {
		const started = Date.now()
		try {
			await cycle()
		} catch (e) {
			console.error('[worker] cycle error:', e instanceof Error ? e.message : e)
		}
		if (once) {
			console.log('[worker] done')
			return
		}
		const elapsed = Date.now() - started
		const wait = Math.max(minCycleMs, backoffMs) - elapsed
		if (wait > 0) await new Promise((r) => setTimeout(r, wait))
	}
}

main().catch((e) => {
	console.error(e)
	process.exit(1)
})
