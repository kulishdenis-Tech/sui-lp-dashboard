/**
 * Plain Node probe (no vite-node): dispose RPC health timer + destroy undici
 * must let the process exit without process.exit().
 * Exit 0 = drained, 3 = still alive after hangWatch.
 */
import http from 'node:http'
import https from 'node:https'

const hangWatch = setTimeout(() => {
	console.error('PROCESS_STILL_ALIVE')
	process.exit(3)
}, 2500)

let healthTimer = setInterval(() => {}, 12_000)
if (typeof healthTimer.unref === 'function') healthTimer.unref()

clearInterval(healthTimer)
healthTimer = null

try {
	const undici = process.getBuiltinModule?.('undici')
	if (undici?.Agent && undici.setGlobalDispatcher) {
		const agent = new undici.Agent({ keepAliveTimeout: 1, keepAliveMaxTimeout: 1, connections: 1 })
		undici.setGlobalDispatcher(agent)
		if (agent.destroy) await agent.destroy()
	} else {
		const dispatcher = undici?.getGlobalDispatcher?.()
		if (dispatcher?.destroy) await dispatcher.destroy()
	}
} catch {
	/* */
}

try {
	http.globalAgent.destroy()
} catch {
	/* */
}
try {
	https.globalAgent.destroy()
} catch {
	/* */
}

clearTimeout(hangWatch)
process.exitCode = 0
