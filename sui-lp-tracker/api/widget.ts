import type { VercelReq, VercelRes } from './_lib/httpRequest.js'
import { q } from './_lib/httpRequest.js'
import { overviewCachePath } from '@/services/server/overviewCache'
import { earningsLogPath, readEarningsLog } from '@/services/server/earningsLog'
import { buildWidgetPayload, mergeWidgetPayloads } from '@/services/server/widgetPayload'

/**
 * GET /api/widget[?wallet=0x…|all]
 * Tiny summary for a phone home-screen widget (net worth, 24h change, lowest HF, LP out of
 * range, unclaimed). Built from the worker's earnings log — no RPC, no secrets, ~400 bytes.
 */
export default function handler(req: VercelReq, res: VercelRes) {
	if ((req.method ?? 'GET').toUpperCase() !== 'GET') {
		res.status(405).json({ error: 'method not allowed' })
		return
	}
	const log = readEarningsLog(earningsLogPath(overviewCachePath()))
	const wanted = q(req.query.wallet).trim().toLowerCase()
	const now = Date.now()
	// Default (no ?wallet=) → all wallets summed; ?wallet=0x… → that wallet only.
	const keys = wanted && wanted !== 'all' ? [wanted] : Object.keys(log.wallets)
	const payload = mergeWidgetPayloads(
		keys.map((k) => buildWidgetPayload(log.wallets[k] ?? [], now)).filter((p): p is NonNullable<typeof p> => p != null),
	)
	if (!payload) {
		res.status(404).json({ error: 'no data yet' })
		return
	}
	res.setHeader('Cache-Control', 'no-store')
	res.status(200).json(payload)
}
