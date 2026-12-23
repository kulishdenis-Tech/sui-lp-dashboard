import type { Plugin } from 'vite'

/**
 * Every screen, desktop or mobile, starts with the same ~200 small modules (store, prices, formatting…).
 * Left alone they become ~30 tiny chunks, and over HTTP/1.1 (six parallel requests, 170 ms away) that is
 * five round trips. This collects what both shells need statically, for one `app-shell` chunk.
 */
const SHELLS = ['/src/components/layout/AppLayout.tsx', '/src/mobile/MobileApp.tsx']

/** Modules reachable from `start` by static imports. */
export function staticReach(start: string, importsOf: (id: string) => readonly string[]): Set<string> {
	const seen = new Set<string>()
	const queue = [start]
	for (let id = queue.pop(); id != null; id = queue.pop()) {
		if (seen.has(id)) continue
		seen.add(id)
		queue.push(...importsOf(id))
	}
	return seen
}

export function shellChunk(): { plugin: Plugin; test: (id: string) => boolean } {
	const shared = new Set<string>()
	return {
		plugin: {
			name: 'shell-chunk',
			apply: 'build',
			buildEnd() {
				const ids = [...this.getModuleIds()]
				const importsOf = (id: string) => this.getModuleInfo(id)?.importedIds ?? []
				const reaches = SHELLS.map((s) => {
					const start = ids.find((id) => id.replaceAll('\\', '/').endsWith(s))
					// A moved file would silently bring the tiny chunks back.
					if (!start) this.error(`shell-chunk: ${s} is not in the build`)
					return staticReach(start, importsOf)
				})
				shared.clear()
				for (const id of reaches[0]!) if (reaches.every((r) => r.has(id))) shared.add(id)
			},
		},
		test: (id) => shared.has(id),
	}
}
