/**
 * Compressed copies of the built files. The first visitor after a deploy used to wait ~3 s while the server
 * compressed half a megabyte of scripts for him, one after another on the main thread. Now `warm()` prepares
 * strong copies in the background, and a request that comes earlier gets a quick one.
 */
import { readFileSync, statSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { promisify } from 'node:util'
import { brotliCompress, brotliCompressSync, constants as zc, gzipSync } from 'node:zlib'
import type { Encoding } from '@/services/server/httpCompress'

const brotliAsync = promisify(brotliCompress)
const brotliParams = (quality: number, size: number) => ({
	params: { [zc.BROTLI_PARAM_QUALITY]: quality, [zc.BROTLI_PARAM_SIZE_HINT]: size },
})
const QUICK = 5
const BEST = 11

type Entry = { mtimeMs: number; br?: Buffer; gzip?: Buffer; best?: boolean }

export function createStaticBodies() {
	const entries = new Map<string, Entry>()

	const entryFor = (file: string): Entry => {
		const { mtimeMs } = statSync(file)
		const hit = entries.get(file)
		if (hit?.mtimeMs === mtimeMs) return hit
		const fresh: Entry = { mtimeMs }
		entries.set(file, fresh)
		return fresh
	}

	return {
		get(file: string, enc: Encoding): Buffer {
			const e = entryFor(file)
			if (enc === 'gzip') return (e.gzip ??= gzipSync(readFileSync(file), { level: 6 }))
			if (!e.br) {
				const raw = readFileSync(file)
				e.br = brotliCompressSync(raw, brotliParams(QUICK, raw.length))
			}
			return e.br
		},

		/** Strong Brotli copies, one file at a time on zlib's own thread. */
		async warm(files: readonly string[]): Promise<number> {
			let done = 0
			for (const file of files) {
				try {
					const e = entryFor(file)
					if (e.best) continue
					const raw = await readFile(file)
					e.br = await brotliAsync(raw, brotliParams(BEST, raw.length))
					e.best = true
					done++
				} catch {
					/* the file was replaced by a new build */
				}
			}
			return done
		},
	}
}

/** Built files in the order a visitor needs them: those named in index.html first. */
export function warmOrder(indexHtml: string, names: readonly string[]): string[] {
	const first = names.filter((n) => indexHtml.includes(n))
	const isFirst = new Set(first)
	return [...first, ...names.filter((n) => !isFirst.has(n))]
}
