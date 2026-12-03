import type { VercelReq, VercelRes } from './_lib/httpRequest.js'
import { q } from './_lib/httpRequest.js'
import { overviewCachePath } from '@/services/server/overviewCache'
import { earningsLogPath, lendingEarned, readEarningsLog } from '@/services/server/earningsLog'
import { kyivParts } from '@/services/server/morningBrief'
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
	// ?debug=lending&day=YYYY-MM-DD — per-interval lending breakdown (read-only diagnostics).
	if (q(req.query.debug) === 'lending') {
		const day = q(req.query.day) || kyivParts(Date.now()).date
		const out: Record<string, unknown[]> = {}
		for (const k of keys) {
			const list = [...(log.wallets[k] ?? [])].sort((x, y) => x.ts - y.ts)
			const rows: unknown[] = []
			for (let i = 1; i < list.length; i++) {
				const a = list[i - 1]!
				const b = list[i]!
				if (kyivParts(b.ts).date !== day) continue
				for (const bk of b.lending ?? []) {
					const ak = a.lending?.find((x) => x.id === bk.id)
					const e = lendingEarned(a, b, bk.id)
					let itokD: number | null = null
					if (ak?.itok && bk.itok) {
						itokD = 0
						for (const [key, [amt, px]] of Object.entries(bk.itok)) {
							const before = ak.itok[key]
							if (before) itokD += (amt - before[0]) * px
						}
					}
					rows.push({
						t: new Date(b.ts).toISOString().slice(11, 16),
						id: bk.id,
						usd: e ? Math.round(e.usd * 1000) / 1000 : null,
						est: e?.estimated ?? null,
						itokD: itokD == null ? null : Math.round(itokD * 1000) / 1000,
						rwD: ak?.rwUSD != null && bk.rwUSD != null ? Math.round((bk.rwUSD - ak.rwUSD) * 1000) / 1000 : null,
						cumD: ak?.cumulative != null && bk.cumulative != null ? Math.round((bk.cumulative - ak.cumulative) * 1000) / 1000 : null,
						perDay: bk.dailyEst ?? null,
						net: Math.round(bk.netUSD),
					})
				}
			}
			out[k.slice(0, 8)] = rows
		}
		res.setHeader('Cache-Control', 'no-store')
		res.status(200).json({ day, books: out })
		return
	}
	const perWallet = keys.map((k) => mergeDailyRows(stored.wallets[k] ?? [], buildDailyRows(log.wallets[k] ?? [])))
	let rows = sumDailyRows(perWallet)
	const days = Number(q(req.query.days))
	if (Number.isFinite(days) && days > 0) rows = rows.slice(-Math.floor(days))
	res.setHeader('Cache-Control', 'no-store')
	res.status(200).json({ v: 1, tz: 'Europe/Kyiv', rows })
}
