/**
 * Sync open + closed LP event history for WATCH_WALLETS → Supabase.
 * Run: npm run lp-history:sync
 *
 * Exit codes: 0 = all ok, 1 = wallet errors, 2 = hard watchdog timeout.
 * Always process.exit after work — undici keep-alive / RPC timers otherwise hang oneshot systemd.
 */
import { installNodeIdbShim } from '../server/nodeIdbShim'
installNodeIdbShim()

import { ensureWatchedWallets } from '../api/_lib/supabaseSnapshots'
import { syncLpHistoryForWallet, type SyncLpHistoryResult } from '../src/services/server/syncLpHistory'
import { releaseNodeSyncHandles } from '../src/services/server/nodeSyncShutdown'

const DEFAULT_HARD_TIMEOUT_MS = 25 * 60 * 1000
const EXIT_FLUSH_MS = 50

function hardTimeoutMs(): number {
	const raw = process.env.SYNC_HARD_TIMEOUT_MS
	const n = raw != null && raw !== '' ? Number(raw) : DEFAULT_HARD_TIMEOUT_MS
	return Number.isFinite(n) && n > 0 ? n : DEFAULT_HARD_TIMEOUT_MS
}

function formatWalletLine(r: SyncLpHistoryResult): string {
	return (
		`[lp-history] ${r.wallet.slice(0, 10)}… ok=${r.ok} closed=${r.closed} new=${r.closedNew} open=${r.open}` +
		` openMode=${r.openMode} rpcCalls=${r.rpcCalls}` +
		(r.incremental ? ' incremental' : ' full') +
		(r.incomplete ? ` incomplete=${r.incompleteReason ?? 'truncated'}` : '') +
		(r.error ? ` error=${r.error}` : '')
	)
}

function exitSoon(code: number): void {
	setTimeout(() => process.exit(code), EXIT_FLUSH_MS).unref?.()
}

export type LpHistorySyncRun = {
	results: SyncLpHistoryResult[]
	exitCode: 0 | 1
}

/** Core sync loop (no process.exit) — used by CLI and exit-drain tests. */
export async function runLpHistorySync(wallets: string[]): Promise<LpHistorySyncRun> {
	const results: SyncLpHistoryResult[] = []
	for (const wallet of wallets) {
		console.log(`[lp-history] syncing ${wallet.slice(0, 10)}…`)
		const r = await syncLpHistoryForWallet(wallet)
		results.push(r)
		console.log(formatWalletLine(r))
	}
	const failed = results.filter((r) => !r.ok).length
	const incomplete = results.filter((r) => r.incomplete).length
	console.log(
		JSON.stringify(
			{
				ok: failed === 0,
				wallets: results.length,
				failed,
				incomplete,
				results,
			},
			null,
			2,
		),
	)
	return { results, exitCode: failed > 0 ? 1 : 0 }
}

async function main(): Promise<void> {
	if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) {
		console.error('Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY')
		exitSoon(1)
		return
	}

	let currentWallet: string | null = null
	const timeoutMs = hardTimeoutMs()
	const watchdog = setTimeout(() => {
		console.error(
			`[lp-history] SYNC_HARD_TIMEOUT_MS=${timeoutMs} exceeded` +
				(currentWallet ? ` hungOn=${currentWallet.slice(0, 10)}…` : ' hungOn=startup'),
		)
		void releaseNodeSyncHandles().finally(() => process.exit(2))
	}, timeoutMs)
	watchdog.unref?.()

	let code: 0 | 1 | 2 = 0
	try {
		const wallets = await ensureWatchedWallets()
		const results: SyncLpHistoryResult[] = []
		for (const wallet of wallets) {
			currentWallet = wallet
			console.log(`[lp-history] syncing ${wallet.slice(0, 10)}…`)
			const r = await syncLpHistoryForWallet(wallet)
			results.push(r)
			console.log(formatWalletLine(r))
		}
		currentWallet = null
		const failed = results.filter((r) => !r.ok).length
		const incomplete = results.filter((r) => r.incomplete).length
		console.log(
			JSON.stringify(
				{
					ok: failed === 0,
					wallets: results.length,
					failed,
					incomplete,
					results,
				},
				null,
				2,
			),
		)
		code = failed > 0 ? 1 : 0
	} catch (e) {
		console.error(e)
		code = 1
	} finally {
		clearTimeout(watchdog)
		try {
			await releaseNodeSyncHandles()
		} catch (e) {
			console.error('[lp-history] shutdown error', e)
		}
		exitSoon(code)
	}
}

const isDirect =
	typeof process.argv[1] === 'string' &&
	(process.argv[1].endsWith('lp-history-sync-once.ts') ||
		process.argv[1].endsWith('lp-history-sync-once.js') ||
		process.argv[1].includes('lp-history-sync-once'))

if (isDirect) {
	void main()
}
