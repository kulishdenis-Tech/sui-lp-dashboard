/* Sui LP dashboard service worker — app shell only, never touches /api/*.
 * - /assets/* (content-hashed): cache-first, kept across deploys so a cached
 *   index.html never points at missing files.
 * - navigations: stale-while-revalidate on index.html → instant start; the
 *   fresh shell is fetched in the background. The page itself checks for a new
 *   build at start (src/utils/appUpdate.ts) with `?fresh=`, which passes through.
 * - icons / manifest: stale-while-revalidate.
 */
const SHELL = 'suilp-shell-v1'
const ASSETS = 'suilp-assets-v1'
const MAX_ASSETS = 160

self.addEventListener('install', () => self.skipWaiting())

self.addEventListener('activate', (event) => {
	event.waitUntil(
		(async () => {
			const keep = new Set([SHELL, ASSETS])
			for (const k of await caches.keys()) if (!keep.has(k)) await caches.delete(k)
			await self.clients.claim()
		})(),
	)
})

async function trim(cache, max) {
	const keys = await cache.keys()
	for (let i = 0; i < keys.length - max; i++) await cache.delete(keys[i])
}

async function revalidate(cache, request, key) {
	try {
		const res = await fetch(request)
		if (res && res.status === 200) await cache.put(key || request, res.clone())
		return res
	} catch {
		return null
	}
}

self.addEventListener('fetch', (event) => {
	const req = event.request
	if (req.method !== 'GET' || req.headers.has('range')) return
	const url = new URL(req.url)
	if (url.origin !== self.location.origin) return
	if (url.pathname.startsWith('/api/') || url.pathname === '/sw.js' || url.searchParams.has('fresh')) return

	if (url.pathname.startsWith('/assets/')) {
		event.respondWith(
			(async () => {
				const cache = await caches.open(ASSETS)
				const hit = await cache.match(req)
				if (hit) return hit
				const res = await fetch(req)
				if (res && res.status === 200) {
					await cache.put(req, res.clone())
					await trim(cache, MAX_ASSETS)
				}
				return res
			})(),
		)
		return
	}

	if (req.mode === 'navigate') {
		event.respondWith(
			(async () => {
				const cache = await caches.open(SHELL)
				const hit = await cache.match('/index.html')
				const fresh = revalidate(cache, new Request('/index.html', { cache: 'no-cache' }), '/index.html')
				if (hit) {
					event.waitUntil(fresh)
					return hit
				}
				const res = await fresh
				return res || Response.error()
			})(),
		)
		return
	}

	event.respondWith(
		(async () => {
			const cache = await caches.open(SHELL)
			const hit = await cache.match(req)
			const fresh = revalidate(cache, req)
			if (hit) {
				event.waitUntil(fresh)
				return hit
			}
			return (await fresh) || Response.error()
		})(),
	)
})
