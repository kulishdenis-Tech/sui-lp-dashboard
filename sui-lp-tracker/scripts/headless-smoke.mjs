/**
 * Headless Chrome: open / and /home, collect pageerror, optional FCP.
 * Usage: node scripts/headless-smoke.mjs [baseUrl]
 */
import { createServer } from 'node:http'
import { readFileSync, existsSync } from 'node:fs'
import { join, extname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawn } from 'node:child_process'

const root = join(fileURLToPath(import.meta.url), '..', '..')
const dist = join(root, 'dist')
const baseArg = process.argv[2]

const MIME = {
	'.html': 'text/html',
	'.js': 'text/javascript',
	'.css': 'text/css',
	'.svg': 'image/svg+xml',
	'.png': 'image/png',
	'.webmanifest': 'application/manifest+json',
	'.woff2': 'font/woff2',
}

async function serveDist() {
	const server = createServer((req, res) => {
		const url = new URL(req.url || '/', 'http://127.0.0.1')
		let filePath = join(dist, url.pathname === '/' ? 'index.html' : url.pathname)
		if (!existsSync(filePath) || !filePath.startsWith(dist)) {
			filePath = join(dist, 'index.html')
		}
		try {
			const body = readFileSync(filePath)
			res.writeHead(200, { 'Content-Type': MIME[extname(filePath)] || 'application/octet-stream' })
			res.end(body)
		} catch {
			res.writeHead(404)
			res.end('not found')
		}
	})
	await new Promise((r) => server.listen(0, '127.0.0.1', r))
	const { port } = server.address()
	return { server, base: `http://127.0.0.1:${port}` }
}

function findChrome() {
	const candidates = [
		process.env.CHROME_PATH,
		'C:\\\\Program Files\\\\Google\\\\Chrome\\\\Application\\\\chrome.exe',
		'C:\\\\Program Files (x86)\\\\Google\\\\Chrome\\\\Application\\\\chrome.exe',
		'/usr/bin/google-chrome',
		'/usr/bin/chromium',
	].filter(Boolean)
	for (const c of candidates) {
		if (existsSync(c)) return c
	}
	return null
}

async function runPuppeteer(base) {
	const puppeteer = await import('puppeteer').catch(() => null)
	if (!puppeteer) return null
	const browser = await puppeteer.default.launch({
		headless: true,
		args: ['--no-sandbox', '--disable-dev-shm-usage'],
	})
	const results = []
	for (const path of ['/', '/home']) {
		const page = await browser.newPage()
		const errors = []
		page.on('pageerror', (e) => errors.push(String(e.message || e)))
		const t0 = Date.now()
		await page.goto(base + path, { waitUntil: 'networkidle0', timeout: 60_000 })
		const fcp = await page.evaluate(() => {
			const entries = performance.getEntriesByType('paint')
			const f = entries.find((e) => e.name === 'first-contentful-paint')
			return f ? f.startTime : null
		})
		const longTasks = await page.evaluate(() => {
			try {
				return performance
					.getEntriesByType('longtask')
					.map((e) => ({ name: e.name, duration: e.duration, start: e.startTime }))
					.filter((e) => e.duration > 200)
			} catch {
				return []
			}
		})
		results.push({ path, ms: Date.now() - t0, fcp, errors, longTasks })
		await page.close()
	}
	await browser.close()
	return results
}

async function runChromeCdp(base) {
	const chrome = findChrome()
	if (!chrome) throw new Error('No Chrome / puppeteer')
	// Minimal: open pages via chrome --headless=new and dump --dump-dom; pageerror needs CDP.
	// Prefer puppeteer; this fallback only checks HTTP 200 + DOM has #root.
	const results = []
	for (const path of ['/', '/home']) {
		const out = await new Promise((resolve, reject) => {
			const child = spawn(
				chrome,
				[
					'--headless=new',
					'--disable-gpu',
					'--no-sandbox',
					`--virtual-time-budget=15000`,
					`--dump-dom`,
					base + path,
				],
				{ windowsHide: true },
			)
			let stdout = ''
			let stderr = ''
			child.stdout.on('data', (d) => (stdout += d))
			child.stderr.on('data', (d) => (stderr += d))
			child.on('error', reject)
			child.on('close', (code) => resolve({ code, stdout, stderr }))
		})
		const hasRoot = out.stdout.includes('id="root"') || out.stdout.includes("id='root'")
		results.push({
			path,
			ms: null,
			fcp: null,
			errors: out.code !== 0 ? [`chrome exit ${out.code}: ${out.stderr.slice(0, 200)}`] : [],
			domOk: hasRoot,
			longTasks: [],
		})
	}
	return results
}

const { server, base } = baseArg
	? { server: null, base: baseArg.replace(/\/$/, '') }
	: await serveDist()

try {
	console.log('[headless] base', base)
	let results = await runPuppeteer(base)
	if (!results) {
		console.log('[headless] puppeteer missing — chrome dump-dom fallback')
		results = await runChromeCdp(base)
	}
	console.log(JSON.stringify(results, null, 2))
	const bad = results.some((r) => (r.errors && r.errors.length) || r.domOk === false)
	process.exit(bad ? 1 : 0)
} finally {
	server?.close()
}
