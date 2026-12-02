import type { EarningsDailyRow } from '@/components/earnings/useEarningsDaily'

export type PeriodId = '7d' | '30d' | 'mtd' | 'qtd' | 'ytd' | 'all'

export const PERIODS: { id: PeriodId; label: string; title: string }[] = [
	{ id: '7d', label: '7D', title: 'Last 7 days including today' },
	{ id: '30d', label: '30D', title: 'Last 30 days including today' },
	{ id: 'mtd', label: 'MTD', title: 'Month to date' },
	{ id: 'qtd', label: 'QTD', title: 'Quarter to date' },
	{ id: 'ytd', label: 'YTD', title: 'Year to date' },
	{ id: 'all', label: 'All', title: 'Everything recorded so far' },
]

/** Kyiv calendar date and the share of that day that has passed. */
export function kyivNow(now: number): { date: string; dayFraction: number } {
	const f = new Intl.DateTimeFormat('en-CA', {
		timeZone: 'Europe/Kyiv',
		year: 'numeric',
		month: '2-digit',
		day: '2-digit',
		hour: '2-digit',
		minute: '2-digit',
		hourCycle: 'h23',
	}).formatToParts(new Date(now))
	const g = (t: string) => f.find((x) => x.type === t)?.value ?? '0'
	return {
		date: `${g('year')}-${g('month')}-${g('day')}`,
		dayFraction: (Number(g('hour')) * 60 + Number(g('minute'))) / 1440,
	}
}

export function addDays(day: string, n: number): string {
	const d = new Date(`${day}T00:00:00Z`)
	d.setUTCDate(d.getUTCDate() + n)
	return d.toISOString().slice(0, 10)
}

const WEEKDAYS = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa']
export function weekdayShort(day: string): string {
	return WEEKDAYS[new Date(`${day}T00:00:00Z`).getUTCDay()] ?? ''
}

export function periodStart(id: PeriodId, today: string): string {
	switch (id) {
		case '7d':
			return addDays(today, -6)
		case '30d':
			return addDays(today, -29)
		case 'mtd':
			return `${today.slice(0, 8)}01`
		case 'qtd': {
			const m = Number(today.slice(5, 7))
			const qm = String(Math.floor((m - 1) / 3) * 3 + 1).padStart(2, '0')
			return `${today.slice(0, 4)}-${qm}-01`
		}
		case 'ytd':
			return `${today.slice(0, 4)}-01-01`
		default:
			return ''
	}
}

const zeroRow = (day: string, capital: number): EarningsDailyRow => ({
	day,
	total: 0,
	lpFees: 0,
	lpRewards: 0,
	vault: 0,
	lending: 0,
	capital,
})

/**
 * One row per calendar day for the chosen period (quiet days are zeros, not gaps).
 * Fixed-length periods always span their full length; the rest start where they begin or at the first recorded day.
 */
export function periodRows(rows: EarningsDailyRow[], id: PeriodId, today: string): EarningsDailyRow[] {
	const byDay = new Map(rows.map((r) => [r.day, r]))
	const first = rows.length ? rows[0]!.day : today
	const start0 = periodStart(id, today)
	const fixed = id === '7d' || id === '30d'
	const start = id === 'all' ? first : fixed ? start0 : start0 > first ? start0 : first
	const out: EarningsDailyRow[] = []
	let capital = 0
	for (const r of rows) if (r.day < start && r.capital > 0) capital = r.capital
	for (let d = start; d <= today; d = addDays(d, 1)) {
		const r = byDay.get(d)
		if (r?.capital) capital = r.capital
		out.push(r ?? zeroRow(d, capital))
		if (out.length > 800) break
	}
	return out
}

export type PeriodStats = {
	sum: number
	n: number
	/** Days the period has really covered (today counts for the hours that passed). */
	covered: number
	avgDay: number
	best: EarningsDailyRow | null
	worst: EarningsDailyRow | null
	/** Capital the % figures are measured against (average end-of-day net worth), 0 when unknown. */
	base: number
}

export function periodStats(points: EarningsDailyRow[], today: string, dayFraction: number): PeriodStats {
	const n = points.length
	const sum = points.reduce((a, r) => a + r.total, 0)
	const covered = Math.max(1, n - 1 + Math.max(dayFraction, 0.04))
	const best = n ? points.reduce((m, r) => (r.total > m.total ? r : m), points[0]!) : null
	const done = n > 1 ? points.filter((r) => r.day !== today) : points
	const worst = done.length ? done.reduce((m, r) => (r.total < m.total ? r : m), done[0]!) : null
	const caps = points.map((r) => r.capital).filter((c) => c > 0)
	const base = caps.length ? caps.reduce((a, c) => a + c, 0) / caps.length : 0
	return { sum, n, covered, avgDay: sum / covered, best, worst, base }
}

function niceStep(span: number): number {
	if (!(span > 0) || !Number.isFinite(span)) return 1
	const exp = Math.floor(Math.log10(span))
	const frac = span / 10 ** exp
	return (frac <= 1 ? 1 : frac <= 2 ? 2 : frac <= 5 ? 5 : 10) * 10 ** exp
}

/** Round axis ticks that always include zero. */
export function niceTicks(min: number, max: number): number[] {
	if (!Number.isFinite(min) || !Number.isFinite(max)) return [0, 1]
	if (min > max) [min, max] = [max, min]
	if (min > 0) min = 0
	if (max < 0) max = 0
	if (min === max) return [0, 1, 2]
	let step = niceStep((max - min) / 4)
	const build = () => {
		const start = Math.floor(min / step) * step
		const end = Math.ceil(max / step) * step
		const t: number[] = []
		for (let v = start; v <= end + step * 0.01; v += step) t.push(Number((Math.round(v / step) * step).toPrecision(12)))
		return t
	}
	let ticks = build()
	while (ticks.length > 6) {
		step = niceStep(step * 2)
		ticks = build()
	}
	return ticks
}
