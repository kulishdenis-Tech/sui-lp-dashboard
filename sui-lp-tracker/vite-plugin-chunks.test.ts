import { describe, expect, it } from 'vitest'
import { chunkFiles } from './vite-plugin-route-preload'
import { staticReach } from './vite-plugin-shell-chunk'

const chunk = (fileName: string, imports: string[] = [], css: string[] = []) => ({
	type: 'chunk',
	fileName,
	imports,
	viteMetadata: { importedCss: new Set(css) },
})
const bundle = Object.fromEntries(
	[
		chunk('entry.js', ['vendor.js'], ['index.css']),
		chunk('vendor.js'),
		chunk('page.js', ['vendor.js', 'shared.js', 'page.js'], ['page.css']),
		chunk('shared.js', ['page.js']),
	].map((c) => [c.fileName, c]),
)

describe('chunk plugins', () => {
	it('a route preload lists its own files and styles, not what the entry already loads', () => {
		const entry = new Set(chunkFiles(bundle, 'entry.js', new Set()))
		expect([...entry].sort()).toEqual(['entry.js', 'index.css', 'vendor.js'])
		expect(chunkFiles(bundle, 'page.js', entry).sort()).toEqual(['page.css', 'page.js', 'shared.js'])
	})

	it('static reach follows cycles once', () => {
		const graph: Record<string, string[]> = { a: ['b', 'c'], b: ['a'], c: [], d: [] }
		expect([...staticReach('a', (id) => graph[id] ?? [])].sort()).toEqual(['a', 'b', 'c'])
	})
})
