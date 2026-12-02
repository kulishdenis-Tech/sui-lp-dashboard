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
const DAY_MS = 86_400_000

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

function dayIndex(day: string): number {
	return Math.round(Date.parse(`${day}T00:00:00Z`) / DAY_MS)
}

/** One row per Kyiv day covered by the samples; income is measured from the previous day's last sample. */
export function buildDailyRows(list: readonly EarningsSample[]): DailyRow[] {
	const groups = new Map<string, EarningsSample[]>()
	for (const s of list) {
		const d = kyivParts(s.ts).date
		const g = groups.get(d)
		if (g) g.push(s)
		else groups.set(d, [s])
	}
	const days = [...groups.keys()].sort()
	const rows: DailyRow[] = []
	let prevDay: string | null = null
	for (const day of days) {
		const g = groups.get(day)!
		const last = g[g.length - 1]!
		const prevLast = prevDay && dayIndex(day) - dayIndex(prevDay) === 1 ? groups.get(prevDay)!.slice(-1)[0]! : null
		const base = prevLast ?? g[0]!
		prevDay = day
		if (base === last) continue
		const rep = periodReport(base, last)
		if (!rep || rep.total == null) continue
		rows.push({
			day,
			total: r2(Math.max(0, rep.total)),
			lpFees: r2(rep.lpFees ?? 0),
			lpRewards: r2(rep.lpRewards ?? 0),
			vault: r2(rep.vaultRewards ?? 0),
			lending: r2(rep.lending?.usd ?? 0),
			capital: r2(Number.isFinite(last.net) ? last.net : 0),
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
