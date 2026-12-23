import type { VercelReq, VercelRes } from './_lib/httpRequest.js'
import { overviewCachePath } from '@/services/server/overviewCache'
import { autopilotSyncPath, readAutopilotSync } from '@/services/server/autopilotSync'

/**
 * GET /api/deploy-status — is the Autopilot bot running the deployed code, and if not, why.
 * Written by the worker; read-only, no secrets.
 */
export default function handler(req: VercelReq, res: VercelRes) {
	if ((req.method ?? 'GET').toUpperCase() !== 'GET') {
		res.status(405).json({ error: 'method not allowed' })
		return
	}
	res.setHeader('Cache-Control', 'no-store')
	const autopilot = readAutopilotSync(autopilotSyncPath(overviewCachePath()))
	res.status(autopilot ? 200 : 404).json(autopilot ? { autopilot } : { error: 'no data yet' })
}
