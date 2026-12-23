/**
 * Compact wire format for portfolio history, plus thinning of old points.
 * Two months of 15-minute snapshots were 1.8 MB of JSON per request; packed and thinned it is ~60 kB raw.
 */
import type { PortfolioSnapshot } from '@/services/portfolioSnapshotIdb'

export const SNAPSHOT_BUCKET_MS = 15 * 60 * 1000
const HOUR = 3600_000
const DAY = 24 * HOUR

/** Full 15-minute detail this far back; then hourly; then one point per 4 hours. */
export const SNAPSHOT_FULL_DETAIL_MS = 8 * DAY
const HOURLY_MS = 35 * DAY

/** [bucket index, ts − bucket (ms), LP, Aftermath, lending net, wallet, total, 0 complete | 1 incomplete | 2 unknown] */
export type PackedSnapshot = [number, number, number, number, number, number, number, 0 | 1 | 2]

export type PackedSnapshots = { v: 2; wallet: string; rows: PackedSnapshot[] }

const cents = (n: number) => (Number.isFinite(n) ? Math.round(n * 100) / 100 : 0)

export function packSnapshots(wallet: string, snaps: readonly PortfolioSnapshot[]): PackedSnapshots {
	return {
		v: 2,
		wallet: wallet.toLowerCase(),
		rows: snaps.map((s) => [
			Math.round(s.hourBucket / SNAPSHOT_BUCKET_MS),
			Math.round(s.ts - s.hourBucket),
			cents(s.lpUSD),
			cents(s.aftermathUSD),
			cents(s.lendingNetUSD),
			cents(s.walletUSD),
			cents(s.totalUSD),
			s.incomplete === true ? 1 : s.incomplete === false ? 0 : 2,
		]),
	}
}

export function unpackSnapshots(packed: unknown): PortfolioSnapshot[] | null {
	const p = packed as Partial<PackedSnapshots> | null
	if (!p || p.v !== 2 || typeof p.wallet !== 'string' || !Array.isArray(p.rows)) return null
	const out: PortfolioSnapshot[] = []
	for (const r of p.rows) {
		if (!Array.isArray(r) || r.length < 8 || r.some((x) => typeof x !== 'number' || !Number.isFinite(x))) continue
		const hourBucket = r[0] * SNAPSHOT_BUCKET_MS
		out.push({
			id: `${p.wallet}|${hourBucket}`,
			walletAddr: p.wallet,
			hourBucket,
			ts: hourBucket + r[1],
			lpUSD: r[2],
			aftermathUSD: r[3],
			lendingNetUSD: r[4],
			walletUSD: r[5],
			totalUSD: r[6],
			...(r[7] === 2 ? {} : { incomplete: r[7] === 1 }),
		})
	}
	return out
}

/** Last complete point of each step (or the last one when none is complete). Input sorted by time. */
export function thinSnapshots(sorted: readonly PortfolioSnapshot[], now = Date.now()): PortfolioSnapshot[] {
	const out: PortfolioSnapshot[] = []
	let key = -1
	for (const s of sorted) {
		const age = now - s.ts
		if (age <= SNAPSHOT_FULL_DETAIL_MS) {
			out.push(s)
			key = -1
			continue
		}
		const step = age <= HOURLY_MS ? HOUR : 4 * HOUR
		// Steps of different sizes never share a key: 4-hour indexes are far below hourly ones.
		const k = Math.floor(s.ts / step)
		const last = out[out.length - 1]
		if (k === key && last) {
			if (s.incomplete !== true || last.incomplete === true) out[out.length - 1] = s
		} else {
			out.push(s)
			key = k
		}
	}
	return out
}
