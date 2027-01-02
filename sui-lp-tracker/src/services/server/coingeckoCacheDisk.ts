import fs from 'node:fs'
import path from 'node:path'
import { overviewCachePath } from '@/services/server/overviewCache'
import { setCoingeckoStore, type CgSnapshot } from '@/services/spotPrice/coingecko24hBatch'

/** One CoinGecko answer for all server processes: dashboard, worker, history sync and snapshot. */
export function coingeckoCachePath(): string {
	return path.join(path.dirname(overviewCachePath()), 'coingecko-cache.json')
}

export function coingeckoFileStore(file: string) {
	return {
		load: (): CgSnapshot | null => {
			try {
				const s = JSON.parse(fs.readFileSync(file, 'utf8')) as CgSnapshot
				const ok = s?.rows && typeof s.rows === 'object' && Number.isFinite(s.at) && Number.isFinite(s.retryAt)
				return ok ? s : null
			} catch {
				return null
			}
		},
		save: (s: CgSnapshot): void => {
			try {
				fs.mkdirSync(path.dirname(file), { recursive: true })
				// Several processes write: each needs a temporary file of its own.
				const tmp = `${file}.${process.pid}.tmp`
				fs.writeFileSync(tmp, JSON.stringify(s))
				fs.renameSync(tmp, file)
			} catch {
				/* best effort */
			}
		},
	}
}

let installed = false

export function installCoingeckoCacheDisk(): void {
	if (installed || process.env.VITEST) return
	installed = true
	setCoingeckoStore(coingeckoFileStore(coingeckoCachePath()))
}
