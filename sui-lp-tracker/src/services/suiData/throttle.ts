/**
 * Lightweight throttle for public Mysten gRPC/GraphQL (rate-limited public-good).
 * Mirrors the spirit of dashboard JSON-RPC pool gaps without multi-URL failover.
 *
 * Override via env for harness experiments:
 *   SUI_DATA_MAX_IN_FLIGHT (default 4) · SUI_DATA_MIN_GAP_MS (default 60)
 */

import { nodeEnv } from '@/utils/nodeEnv'

const MAX_IN_FLIGHT = Math.max(
	1,
	Math.min(8, Number(nodeEnv.SUI_DATA_MAX_IN_FLIGHT ?? 4) || 4),
)
const MIN_GAP_MS = Math.max(
	0,
	Math.min(500, Number(nodeEnv.SUI_DATA_MIN_GAP_MS ?? 60) || 60),
)

let inFlight = 0
let lastStart = 0
const waiters: Array<() => void> = []

function kick(): void {
	while (inFlight < MAX_IN_FLIGHT && waiters.length > 0) {
		const now = Date.now()
		const wait = Math.max(0, MIN_GAP_MS - (now - lastStart))
		if (wait > 0 && inFlight > 0) {
			setTimeout(kick, wait)
			return
		}
		const next = waiters.shift()
		if (!next) return
		inFlight += 1
		lastStart = Date.now()
		next()
	}
}

export async function withSuiDataThrottle<T>(fn: () => Promise<T>): Promise<T> {
	await new Promise<void>((resolve) => {
		waiters.push(resolve)
		kick()
	})
	try {
		return await fn()
	} finally {
		inFlight = Math.max(0, inFlight - 1)
		kick()
	}
}
