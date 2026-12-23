/**
 * Pool lists take 4–8 s to read from the DEX APIs and barely change within minutes. A list younger than
 * `freshMs` is returned as is; an older one is returned at once and re-read in the background; past `maxMs`
 * the caller waits for a new read.
 *
 * Only for lists. A single pool (the price a deposit is built from) is always read live.
 */
export interface StaleCacheOptions {
	freshMs: number
	maxMs: number
	now?: () => number
}

export function createStaleCache<T>({ freshMs, maxMs, now = Date.now }: StaleCacheOptions) {
	const kept = new Map<string, { value: T; atMs: number }>()
	const running = new Map<string, Promise<T>>()

	const read = (key: string, load: () => Promise<T>, worthKeeping: (value: T) => boolean): Promise<T> => {
		const already = running.get(key)
		if (already) return already
		const run = load()
			.then((value) => {
				if (worthKeeping(value)) kept.set(key, { value, atMs: now() })
				return value
			})
			.finally(() => running.delete(key))
		running.set(key, run)
		return run
	}

	return {
		async get(
			key: string,
			load: () => Promise<T>,
			worthKeeping: (value: T) => boolean = () => true,
		): Promise<{ value: T; ageMs: number }> {
			const hit = kept.get(key)
			const ageMs = hit ? now() - hit.atMs : Infinity
			if (hit && ageMs <= maxMs) {
				if (ageMs > freshMs) void read(key, load, worthKeeping).catch(() => {})
				return { value: hit.value, ageMs }
			}
			return { value: await read(key, load, worthKeeping), ageMs: 0 }
		},
	}
}
