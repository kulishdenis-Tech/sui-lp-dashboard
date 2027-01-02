/**
 * The installed app starts from its saved shell (public/sw.js), so the first open after a deploy still ran
 * the old version, with the new server's data: a position the old code does not know showed up as something
 * else. The page now asks the server which build is current and moves to it by itself.
 *
 * It reloads only when that cannot interrupt anything: right after the start, or on return after a long
 * absence, never with a dialog open, a field in focus or a request waiting in the wallet app.
 */
import { OKX_PENDING_CONNECT_KEY, OKX_PENDING_TX_KEY } from '@/wallet/okxPendingKey'

/** Same cache name as in public/sw.js. */
const SHELL_CACHE = 'suilp-shell-v1'
const DONE_KEY = 'suilp.updatedTo'
/** An answer that comes later than this after the start waits for the next open. */
export const START_WINDOW_MS = 10_000
/** Signing in a wallet app takes minutes at most; a longer absence is a new visit. */
export const AWAY_MS = 15 * 60_000

/** Entry script of a build, from its index.html. Its hash changes with every build. */
export function entryOf(html: string): string | null {
	for (const tag of html.match(/<script\b[^>]*>/g) ?? []) {
		if (!/type="module"/.test(tag)) continue
		const src = tag.match(/src="(\/assets\/[^"]+\.js)"/)?.[1]
		if (src) return src
	}
	return null
}

export function shouldReload(input: {
	running: string | null
	latest: string | null
	/** Build this session already reloaded for: never twice, or a stuck cache would loop. */
	alreadyDone: string | null
	busy: boolean
	/** ms since the start, or since the return to the app. */
	sinceMs: number
}): boolean {
	const { running, latest, alreadyDone, busy, sinceMs } = input
	if (!running || !latest || running === latest || latest === alreadyDone) return false
	return !busy && sinceMs <= START_WINDOW_MS
}

function isBusy(): boolean {
	if (document.querySelector('[role="dialog"]')) return true
	const el = document.activeElement
	if (el && /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName)) return true
	try {
		return [OKX_PENDING_TX_KEY, OKX_PENDING_CONNECT_KEY].some((k) => localStorage.getItem(k) != null)
	} catch {
		return false
	}
}

function session(set?: string): string | null {
	try {
		if (set != null) sessionStorage.setItem(DONE_KEY, set)
		return sessionStorage.getItem(DONE_KEY)
	} catch {
		// Without the note a loop could not be ruled out.
		return set != null ? null : 'unknown'
	}
}

async function check(running: string | null, sinceMs: () => number): Promise<void> {
	const alreadyDone = session()
	if (!running || alreadyDone === 'unknown') return
	// `fresh` tells the service worker to stay out of it.
	const res = await fetch(`/index.html?fresh=${Date.now()}`, { cache: 'no-store' })
	if (!res.ok) return
	const html = await res.text()
	const latest = entryOf(html)
	const go = () => shouldReload({ running, latest, alreadyDone, busy: isBusy(), sinceMs: sinceMs() })
	if (!go()) return
	if ('caches' in window) {
		// The reload is answered from this cache: it has to hold the new page first.
		const cache = await caches.open(SHELL_CACHE)
		await cache.put('/index.html', new Response(html, { headers: { 'Content-Type': 'text/html; charset=utf-8' } }))
		if (!go()) return
	}
	if (session(latest!) !== latest) return
	window.location.reload()
}

export function installAppUpdate(): void {
	const running = entryOf(document.documentElement.outerHTML)
	const run = () => {
		const from = Date.now()
		void check(running, () => Date.now() - from).catch(() => {})
	}
	run()
	let hiddenAt: number | null = null
	document.addEventListener('visibilitychange', () => {
		if (document.visibilityState === 'hidden') {
			hiddenAt = Date.now()
			return
		}
		if (hiddenAt != null && Date.now() - hiddenAt >= AWAY_MS) run()
		hiddenAt = null
	})
}
