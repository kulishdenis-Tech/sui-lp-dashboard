import type { VercelReq, VercelRes } from './_lib/httpRequest.js'
import { q } from './_lib/httpRequest.js'
import { overviewCachePath } from '@/services/server/overviewCache'
import { earningsLogPath, readEarningsLog } from '@/services/server/earningsLog'
import {
	buildDailyRows,
	earningsDailyPath,
	mergeDailyRows,
	readEarningsDaily,
	sumDailyRows,
} from '@/services/server/earningsDaily'

/**
 * GET /api/earnings-daily[?wallet=0x…|all&days=90]
 * Daily income (Kyiv days): LP fees, LP rewards, vault rewards, lending. Persisted rows (worker) merged
 * with rows computed fresh from the 15-min earnings log. Default: all wallets summed.
 */
export default function handler(req: VercelReq, res: VercelRes) {
	if ((req.method ?? 'GET').toUpperCase() !== 'GET') {
		res.status(405).json({ error: 'method not allowed' })
		return
	}
	const logFile = earningsLogPath(overviewCachePath())
	const log = readEarningsLog(logFile)
	const stored = readEarningsDaily(earningsDailyPath(logFile))
	const wanted = q(req.query.wallet).trim().toLowerCase()
	const keys = wanted && wanted !== 'all' ? [wanted] : [...new Set([...Object.keys(log.wallets), ...Object.keys(stored.wallets)])]
	const perWallet = keys.map((k) => mergeDailyRows(stored.wallets[k] ?? [], buildDailyRows(log.wallets[k] ?? [])))
	let rows = sumDailyRows(perWallet)
	const days = Number(q(req.query.days))
	if (Number.isFinite(days) && days > 0) rows = rows.slice(-Math.floor(days))
	res.setHeader('Cache-Control', 'no-store')
	res.status(200).json({ v: 1, tz: 'Europe/Kyiv', rows })
}
