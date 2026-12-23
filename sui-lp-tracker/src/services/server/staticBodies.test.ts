import { mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { brotliDecompressSync, gunzipSync } from 'node:zlib'
import { afterAll, describe, expect, it } from 'vitest'
import { createStaticBodies, warmOrder } from './staticBodies'

const dir = mkdtempSync(path.join(tmpdir(), 'static-'))
afterAll(() => rmSync(dir, { recursive: true, force: true }))
const text = (seed: string) => Array.from({ length: 4000 }, (_, i) => `const ${seed}${i % 97} = ${i};`).join('\n')

describe('static bodies', () => {
	it('answers at once, then serves the smaller warmed copy', async () => {
		const file = path.join(dir, 'a.js')
		writeFileSync(file, text('a'))
		const bodies = createStaticBodies()
		const quick = bodies.get(file, 'br')
		expect(await bodies.warm([file, path.join(dir, 'gone.js')])).toBe(1)
		const best = bodies.get(file, 'br')
		expect(best.length).toBeLessThan(quick.length)
		expect(brotliDecompressSync(best).toString()).toBe(text('a'))
		expect(gunzipSync(bodies.get(file, 'gzip')).toString()).toBe(text('a'))
		expect(await bodies.warm([file])).toBe(0)
	})

	it('a rebuilt file is compressed again', () => {
		const file = path.join(dir, 'index.html')
		writeFileSync(file, 'old '.repeat(500))
		const bodies = createStaticBodies()
		bodies.get(file, 'br')
		writeFileSync(file, 'new '.repeat(500))
		utimesSync(file, new Date(), new Date(Date.now() + 5000))
		expect(brotliDecompressSync(bodies.get(file, 'br')).toString()).toContain('new')
	})

	it('first-screen files come first', () => {
		expect(warmOrder('<script src="/assets/entry.js">', ['big.js', 'entry.js', 'z.css'])).toEqual(['entry.js', 'big.js', 'z.css'])
	})
})
