import type { VercelReq, VercelRes } from './_lib/httpRequest.js'
import { q } from './_lib/httpRequest.js'
import {
	portfolioStateCachePath,
	readPortfolioStateCache,
} from '@/services/server/portfolioStateServer'

/**
 * GET /api/portfolio-state?wallet=0x…
 * Last full portfolio state computed by the worker (no RPC, no secrets). Used to paint
 * the dashboard instantly on a device with no local cache; the client then revalidates.
 */
export default function handler(req: VercelReq, res: VercelRes) {
	if ((req.method ?? 'GET').toUpperCase() !== 'GET') {
		res.status(405).json({ error: 'method not allowed' })
		return
	}
	const wallet = q(req.query.wallet).trim().toLowerCase()
	if (!wallet.startsWith('0x') || wallet.length < 66) {
		res.status(400).json({ error: 'invalid wallet' })
		return
	}
	const cache = readPortfolioStateCache(portfolioStateCachePath())
	const state = cache.wallets[wallet]
	if (!state) {
		res.status(404).json({ error: 'state not found' })
		return
	}
	res.setHeader('Cache-Control', 'no-store')
	res.status(200).json({ ...state, ageMs: Math.max(0, Date.now() - state.savedAt) })
}
