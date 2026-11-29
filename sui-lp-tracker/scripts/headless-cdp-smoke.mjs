/**
 * Headless Chrome + CDP: pageerror on / and /home, FCP, long tasks >200ms.
 */
import { createServer } from 'node:http'
import { readFileSync, existsSync, mkdtempSync, rmSync } from 'node:fs'
import { join, extname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawn } from 'node:child_process'
import { tmpdir } from 'node:os'
import net from 'node:net'

const root = join(fileURLToPath(import.meta.url), '..', '..')
const dist = join(root, 'dist')

const MIME = {
	'.html': 'text/html',
	'.js': 'text/javascript',
	'.css': 'text/css',
	'.svg': 'image/svg+xml',
	'.png': 'image/png',
	'.webmanifest': 'application/manifest+json',
}

function findChrome() {
	const candidates = [
		process.env.CHROME_PATH,
		'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
		'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
	].filter(Boolean)
	for (const c of candidates) if (existsSync(c)) return c
	return null
}

function freePort() {
	return new Promise((resolve, reject) => {
		const s = net.createServer()
		s.listen(0, '127.0.0.1', () => {
			const { port } = s.address()
			s.close(() => resolve(port))
		})
		s.on('error', reject)
	})
}

async function serveDist() {
	const server = createServer((req, res) => {
		const url = new URL(req.url || '/', 'http://127.0.0.1')
		let filePath = join(dist, url.pathname === '/' ? 'index.html' : decodeURIComponent(url.pathname))
		if (!filePath.startsWith(dist) || !existsSync(filePath)) filePath = join(dist, 'index.html')
		try {
			const body = readFileSync(filePath)
			res.writeHead(200, { 'Content-Type': MIME[extname(filePath)] || 'application/octet-stream' })
			res.end(body)
		} catch {
			res.writeHead(404)
			res.end('nf')
		}
	})
	await new Promise((r) => server.listen(0, '127.0.0.1', r))
	return { server, base: `http://127.0.0.1:${server.address().port}` }
}

async function cdp(wsUrl, method, params = {}) {
	const { default: WebSocket } = await import('ws').catch(() => ({ default: null }))
	if (!WebSocket) {
		// Node 22+ may not have ws; use undici+experimental — prefer global fetch to /json
		throw new Error('ws package required for CDP')
	}
	return new Promise((resolve, reject) => {
		const ws = new WebSocket(wsUrl)
		const id = 1
		const timer = setTimeout(() => {
			ws.close()
			reject(new Error(`CDP timeout ${method}`))
		}, 30_000)
		ws.on('open', () => ws.send(JSON.stringify({ id, method, params })))
		ws.on('message', (raw) => {
			const msg = JSON.parse(String(raw))
			if (msg.id === id) {
				clearTimeout(timer)
				ws.close()
				if (msg.error) reject(new Error(JSON.stringify(msg.error)))
				else resolve(msg.result)
			}
		})
		ws.on('error', reject)
	})
}

async function withSession(wsUrl, fn) {
	const { default: WebSocket } = await import('ws')
	const ws = new WebSocket(wsUrl)
	await new Promise((res, rej) => {
		ws.on('open', res)
		ws.on('error', rej)
	})
	let nextId = 1
	const pending = new Map()
	const events = []
	ws.on('message', (raw) => {
		const msg = JSON.parse(String(raw))
		if (msg.id && pending.has(msg.id)) {
			const { resolve, reject } = pending.get(msg.id)
			pending.delete(msg.id)
			if (msg.error) reject(new Error(JSON.stringify(msg.error)))
			else resolve(msg.result)
		} else if (msg.method) events.push(msg)
	})
	const send = (method, params = {}) =>
		new Promise((resolve, reject) => {
			const id = nextId++
			pending.set(id, { resolve, reject })
			ws.send(JSON.stringify({ id, method, params }))
		})
	try {
		return await fn(send, events)
	} finally {
		ws.close()
	}
}

const chrome = findChrome()
if (!chrome) {
	console.error('Chrome not found')
	process.exit(2)
}

const { server, base } = await serveDist()
const dbgPort = await freePort()
const profile = mkdtempSync(join(tmpdir(), 'sui-lp-chrome-'))
const child = spawn(
	chrome,
	[
		'--headless=new',
		'--disable-gpu',
		'--no-first-run',
		'--no-default-browser-check',
		`--user-data-dir=${profile}`,
		`--remote-debugging-port=${dbgPort}`,
		'about:blank',
	],
	{ windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] },
)

await new Promise((r) => setTimeout(r, 1500))

try {
	const ver = await fetch(`http://127.0.0.1:${dbgPort}/json/version`).then((r) => r.json())
	const browserWs = ver.webSocketDebuggerUrl
	const results = []
	for (const path of ['/', '/home']) {
		const { default: WebSocket } = await import('ws')
		// open new tab via /json/new
		const tab = await fetch(`http://127.0.0.1:${dbgPort}/json/new?${encodeURIComponent(base + path)}`, {
			method: 'PUT',
		}).then((r) => r.json())
		const pageErrors = []
		const longTasks = []
		let fcp = null
		await withSession(tab.webSocketDebuggerUrl, async (send, events) => {
			await send('Runtime.enable')
			await send('Page.enable')
			await send('Performance.enable')
			const errHandler = (msg) => {
				if (msg.method === 'Runtime.exceptionThrown') {
					const desc = msg.params?.exceptionDetails?.exception?.description
						|| msg.params?.exceptionDetails?.text
						|| 'exception'
					pageErrors.push(String(desc).split('\n')[0])
				}
			}
			const prevOn = events.push.bind(events)
			// poll events array while navigating
			await send('Page.navigate', { url: base + path })
			const t0 = Date.now()
			while (Date.now() - t0 < 20_000) {
				for (const e of events.splice(0)) errHandler(e)
				await new Promise((r) => setTimeout(r, 200))
				const ready = await send('Runtime.evaluate', {
					expression: `document.readyState + '|' + (document.getElementById('root')?.childElementCount ?? 0)`,
					returnByValue: true,
				})
				const v = String(ready.result?.value ?? '')
				if (v.startsWith('complete|') && Number(v.split('|')[1]) > 0) break
			}
			for (const e of events.splice(0)) errHandler(e)
			const paint = await send('Runtime.evaluate', {
				expression: `(() => { const e = performance.getEntriesByType('paint').find(x => x.name === 'first-contentful-paint'); return e ? e.startTime : null })()`,
				returnByValue: true,
			})
			fcp = paint.result?.value ?? null
			try {
				await send('PerformanceObserver' in globalThis ? 'Runtime.evaluate' : 'Runtime.evaluate', {
					expression: `(() => { try { return performance.getEntriesByType('longtask').filter(e => e.duration > 200).map(e => ({duration:e.duration,start:e.startTime})) } catch { return [] } })()`,
					returnByValue: true,
				}).then((r) => {
					const arr = r.result?.value
					if (Array.isArray(arr)) longTasks.push(...arr)
				})
			} catch { /* ignore */ }
			void prevOn
			void WebSocket
			void browserWs
		})
		results.push({ path, fcpMs: fcp, pageerrors: pageErrors, longTasksOver200ms: longTasks })
		// close tab
		try {
			await fetch(`http://127.0.0.1:${dbgPort}/json/close/${tab.id}`)
		} catch { /* ignore */ }
	}
	console.log(JSON.stringify({ base, results }, null, 2))
	const bad = results.some((r) => r.pageerrors.length > 0)
	process.exitCode = bad ? 1 : 0
} catch (e) {
	console.error(e)
	process.exitCode = 1
} finally {
	child.kill()
	server.close()
	try {
		rmSync(profile, { recursive: true, force: true })
	} catch { /* ignore */ }
}
