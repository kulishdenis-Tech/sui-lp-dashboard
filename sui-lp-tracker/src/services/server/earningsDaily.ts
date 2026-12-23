/**
 * Daily earnings series (Kyiv days): LP fees + rewards + vault + lending income per day.
 * Computed from the 15-min earnings log (which keeps ~35 days) and persisted by the worker in
 * `earnings-daily.json`, so history outlives the log's retention window.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import type { EarningsSample } from '@/services/server/earningsLog'
import { periodReport } from '@/services/server/earningsReport'
import { kyivParts } from '@/services/server/morningBrief'

export type DailyRow = {
	/** Kyiv calendar day, YYYY-MM-DD. */
	day: string
	total: number
	lpFees: number
	lpRewards: number
	vault: number
	lending: number
	/** Net worth at the end of the day (capital base for % figures); 0 when unknown (older rows). */
	capital: number
}

export type EarningsDailyFile = { version: 1; wallets: Record<string, DailyRow[]> }

const r2 = (n: number) => Math.round(n * 100) / 100

export function earningsDailyPath(earningsLogFile: string): string {
	return earningsLogFile.replace(/earnings-log\.json$/, 'earnings-daily.json')
}

export function readEarningsDaily(file: string): EarningsDailyFile {
	try {
		const p = JSON.parse(readFileSync(file, 'utf8')) as Partial<EarningsDailyFile>
		if (p?.version === 1 && p.wallets && typeof p.wallets === 'object') return p as EarningsDailyFile
	} catch {
		/* first run */
	}
	return { version: 1, wallets: {} }
}

export function writeEarningsDaily(file: string, data: EarningsDailyFile): void {
	if (!existsSync(path.dirname(file))) mkdirSync(path.dirname(file), { recursive: true })
	const tmp = `${file}.${process.pid}.${Date.now()}.tmp`
	writeFileSync(tmp, JSON.stringify(data), 'utf8')
	renameSync(tmp, file)
}

/**
 * Earned-so-far per LP position / vault is a running total (claimed + unclaimed), so it should only grow.
 * Around a claim the unclaimed part drops at once while the claim reaches the on-chain history a sample
 * or two later; comparing raw neighbours would book the claimed amount a second time when it shows up.
 * Holding each total at its high-water mark counts every dollar once (a dip in reward-token price is
 * simply not counted until accruals pass the old high again).
 */
export function withHighWaterMarks(sorted: readonly EarningsSample[]): EarningsSample[] {
	const lpHigh = new Map<string, number>()
	const vaultHigh = new Map<string, number>()
	const rwHigh = new Map<string, number>()
	return sorted.map((smp) => ({
		...smp,
		lending: smp.lending?.map((b) => {
			if (b.rwUSD == null) return b
			const hi = Math.max(rwHigh.get(b.id) ?? -Infinity, b.rwUSD)
			rwHigh.set(b.id, hi)
			return hi === b.rwUSD ? b : { ...b, rwUSD: hi }
		}),
		positions: smp.positions.map((p) => {
			if (p.earned == null) return p
			// Totals with and without claimed history are different counters.
			const key = `${p.id}|${p.hist ?? 0}`
			const hi = Math.max(lpHigh.get(key) ?? -Infinity, p.earned)
			lpHigh.set(key, hi)
			return hi === p.earned ? p : { ...p, earned: hi }
		}),
		vaults: smp.vaults?.map((v) => {
			if (v.pending == null) return v
			const total = v.pending + (v.claimed ?? 0)
			const hi = Math.max(vaultHigh.get(v.id) ?? -Infinity, total)
			vaultHigh.set(v.id, hi)
			return hi === total ? v : { ...v, pending: hi - (v.claimed ?? 0) }
		}),
	}))
}

type Acc = { total: number; lpFees: number; lpRewards: number; vault: number; lending: number; capital: number }

const STEP_MS = 15 * 60_000

/** Share of the time between two moments that falls on each Kyiv day (15-minute resolution). */
export function dayShares(fromTs: number, toTs: number): Map<string, number> {
	const out = new Map<string, number>()
	const span = toTs - fromTs
	if (!(span > 0)) return out
	// Very long outages: cap the walk at ~120 days, spread evenly at the step size.
	const step = Math.max(STEP_MS, Math.ceil(span / 11_520))
	for (let t = fromTs; t < toTs; t += step) {
		const len = Math.min(step, toTs - t)
		const d = kyivParts(t + len / 2).date
		out.set(d, (out.get(d) ?? 0) + len / span)
	}
	return out
}

/**
 * One row per Kyiv day. Income between two consecutive samples is booked to the day it happened in;
 * after an outage (server off, no samples) the income earned meanwhile is recovered from the cumulative
 * counters at the first sample after it and spread over the outage by time, so no day is lost and
 * nothing is double-counted.
 */
export function buildDailyRows(list: readonly EarningsSample[]): DailyRow[] {
	const sorted = withHighWaterMarks([...list].sort((x, y) => x.ts - y.ts))
	const acc = new Map<string, Acc>()
	const get = (d: string): Acc => {
		let a = acc.get(d)
		if (!a) {
			a = { total: 0, lpFees: 0, lpRewards: 0, vault: 0, lending: 0, capital: 0 }
			acc.set(d, a)
		}
		return a
	}
	for (let i = 0; i < sorted.length; i++) {
		const cur = sorted[i]!
		const dayCur = kyivParts(cur.ts).date
		if (Number.isFinite(cur.net)) get(dayCur).capital = cur.net
		else get(dayCur)
		if (i === 0) continue
		const prev = sorted[i - 1]!
		const rep = periodReport(prev, cur)
		if (!rep || rep.total == null) continue
		const parts = {
			total: rep.total,
			lpFees: rep.lpFees ?? 0,
			lpRewards: rep.lpRewards ?? 0,
			vault: rep.vaultRewards ?? 0,
			lending: rep.lending?.usd ?? 0,
		}
		const dayPrev = kyivParts(prev.ts).date
		const shares = dayPrev === dayCur ? new Map([[dayCur, 1]]) : dayShares(prev.ts, cur.ts)
		for (const [d, f] of shares) {
			const a = get(d)
			a.total += parts.total * f
			a.lpFees += parts.lpFees * f
			a.lpRewards += parts.lpRewards * f
			a.vault += parts.vault * f
			a.lending += parts.lending * f
			if (!a.capital && Number.isFinite(prev.net)) a.capital = prev.net
		}
	}
	const days = [...acc.keys()].sort()
	const rows: DailyRow[] = []
	for (const day of days) {
		const a = acc.get(day)!
		// The first day only counts from its first sample; a lone first sample has nothing to measure.
		if (sorted.length < 2) continue
		rows.push({
			day,
			total: r2(a.total),
			lpFees: r2(a.lpFees),
			lpRewards: r2(a.lpRewards),
			vault: r2(a.vault),
			lending: r2(a.lending),
			capital: r2(a.capital),
		})
	}
	return rows
}

/** Fresh rows win for the days they cover; older stored days are kept. Sorted ascending. */
export function mergeDailyRows(stored: readonly DailyRow[], fresh: readonly DailyRow[]): DailyRow[] {
	const byDay = new Map<string, DailyRow>()
	for (const r of stored) byDay.set(r.day, r)
	for (const r of fresh) byDay.set(r.day, r)
	return [...byDay.values()].sort((a, b) => (a.day < b.day ? -1 : 1))
}

/** Sum several wallets' rows day by day. */
export function sumDailyRows(lists: readonly (readonly DailyRow[])[]): DailyRow[] {
	const byDay = new Map<string, DailyRow>()
	for (const list of lists) {
		for (const r of list) {
			const a = byDay.get(r.day)
			byDay.set(
				r.day,
				a
					? {
							day: r.day,
							total: r2(a.total + r.total),
							lpFees: r2(a.lpFees + r.lpFees),
							lpRewards: r2(a.lpRewards + r.lpRewards),
							vault: r2(a.vault + r.vault),
							lending: r2(a.lending + r.lending),
							capital: r2((a.capital ?? 0) + (r.capital ?? 0)),
						}
					: { ...r },
			)
		}
	}
	return [...byDay.values()].sort((a, b) => (a.day < b.day ? -1 : 1))
}
