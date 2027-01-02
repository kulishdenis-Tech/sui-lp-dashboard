import type { VercelReq, VercelRes } from './_lib/httpRequest.js'
import { installCoingeckoCacheDisk } from '@/services/server/coingeckoCacheDisk'
import { coingeckoSnapshot } from '@/services/spotPrice/coingecko24hBatch'

installCoingeckoCacheDisk()

/** GET /api/coingecko — the server's copy of CoinGecko prices for the known coins: `{ rows, at }`. */
export default async function handler(req: VercelReq, res: VercelRes) {
	if ((req.method ?? 'GET').toUpperCase() !== 'GET') {
		res.status(405).json({ error: 'GET only' })
		return
	}
	const { rows, at } = await coingeckoSnapshot()
	res.status(200).json({ rows, at })
}
