import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { entryOf, shouldReload, START_WINDOW_MS } from '@/utils/appUpdate'

const page = (hash: string) =>
	`<head><script>var a=1</script><link rel="modulepreload" href="/assets/x-1.js"><script type="module" crossorigin src="/assets/index-${hash}.js"></script></head>`

describe('app update', () => {
	it('finds the entry script of a build', () => {
		expect(entryOf(page('AAA'))).toBe('/assets/index-AAA.js')
		expect(entryOf('<html>offline</html>')).toBeNull()
	})

	const base = { running: '/assets/index-A.js', latest: '/assets/index-B.js', alreadyDone: null, busy: false, sinceMs: 300 }
	it('moves to a new build right after the start', () => {
		expect(shouldReload(base)).toBe(true)
		expect(shouldReload({ ...base, latest: base.running })).toBe(false)
	})
	it('never interrupts and never loops', () => {
		expect(shouldReload({ ...base, busy: true })).toBe(false)
		expect(shouldReload({ ...base, sinceMs: START_WINDOW_MS + 1 })).toBe(false)
		expect(shouldReload({ ...base, alreadyDone: base.latest })).toBe(false)
		// A later deploy in the same session is a new target.
		expect(shouldReload({ ...base, alreadyDone: base.latest, latest: '/assets/index-C.js' })).toBe(true)
	})
	it('an unreadable answer changes nothing', () => {
		expect(shouldReload({ ...base, latest: null })).toBe(false)
		expect(shouldReload({ ...base, running: null })).toBe(false)
	})
	it('the service worker keeps the same cache name and lets the check through', () => {
		const sw = readFileSync('public/sw.js', 'utf8')
		expect(sw).toContain("const SHELL = 'suilp-shell-v1'")
		expect(sw).toContain("searchParams.has('fresh')")
	})
})
