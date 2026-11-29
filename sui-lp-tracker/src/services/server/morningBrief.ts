/**
 * Morning Telegram brief (07:00 Europe/Kyiv): totals + deltas vs yesterday, LP earnings
 * (24h, per position with range / state / dynamics) and lending status.
 * Pure builder over the earnings log; the worker does scheduling + sending.
 */
import {
	earnedDelta,
	lendingEarned,
	totalLendingEarned,
	outOfRangeForMs,
	sampleAtOrBefore,
	totalEarnedDelta,
	type EarningsSample,
	type LpSamplePosition,
} from '@/services/server/earningsLog'
import { periodReport, unclaimedNow } from '@/services/server/earningsReport'
import { DEFAULT_ALERT_CONFIG } from '@/services/server/alerts'
import type { OverviewRiskLite } from '@/services/server/overviewTypes'

const DAY_MS = 24 * 3600_000
const MAX_LP_LINES = 5
const EARN_MIN_USD = 0.005

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

export function kyivParts(now: number): { date: string; hour: number } {
	const f = new Intl.DateTimeFormat('en-CA', {
		timeZone: 'Europe/Kyiv',
		year: 'numeric',
		month: '2-digit',
		day: '2-digit',
		hour: '2-digit',
		hourCycle: 'h23',
	}).formatToParts(new Date(now))
	const g = (t: string) => f.find((x) => x.type === t)?.value ?? ''
	return { date: `${g('year')}-${g('month')}-${g('day')}`, hour: Number(g('hour')) }
}

/** Send once per Kyiv day, between 07:00 and 12:00 (a worker that was down all morning skips the day). */
export function shouldSendBrief(now: number, lastDay: string | null): boolean {
	const { date, hour } = kyivParts(now)
	return hour >= 7 && hour < 12 && date !== lastDay
}

const money = (n: number) => `$${Math.round(n).toLocaleString('en-US')}`
const money2 = (n: number) => `$${n.toFixed(2)}`
function signed(n: number, digits = 0): string {
	const abs = Math.abs(n)
	const body = digits === 0 ? Math.round(abs).toLocaleString('en-US') : abs.toFixed(digits)
	if (Number(body.replace(/,/g, '')) === 0) return '±$0'
	return `${n < 0 ? '−' : '+'}$${body}`
}
function price(n: number | null): string {
	if (n == null) return '?'
	if (n >= 100) return n.toFixed(0)
	if (n >= 1) return n.toFixed(2)
	return n.toFixed(4)
}
function dur(ms: number): string {
	const m = Math.max(0, Math.round(ms / 60_000))
	if (m < 60) return `${m}m`
	const h = Math.floor(m / 60)
	return h < 24 ? `${h}h${m % 60 ? ` ${m % 60}m` : ''}` : `${Math.floor(h / 24)}d ${h % 24}h`
}
function trend(today: number, yday: number | null): string {
	if (yday == null) return ''
	if (today > yday * 1.1) return ' ↑'
	if (today < yday * 0.9) return ' ↓'
	return ' →'
}
function deltaLine(label: string, now: number, prev: number | null): string {
	return prev == null ? label.replace('{d}', '') : label.replace('{d}', `  (${signed(now - prev)})`)
}


function pctVs(now: number, prev: number | null): string {
	if (prev == null || prev <= 0) return ''
	const c = Math.round(((now - prev) / prev) * 100)
	return c === 0 ? '' : `, ${c > 0 ? '+' : '−'}${Math.abs(c)}%`
}

/** Overall earnings + unclaimed rewards, the first thing in both briefs. */
export function overallBlock(cur: EarningsSample, from: EarningsSample | null, prevFrom: EarningsSample | null, label = '24h'): string[] {
	const out: string[] = []
	const r = periodReport(from, cur)
	const prev = periodReport(prevFrom, from)
	if (!r || r.total == null) {
		out.push(`💵 <b>Earned ${label}:</b> collecting data`)
	} else {
		out.push(`💵 <b>Earned ${label}: ${money2(r.total)}</b>${prev?.total != null ? `  (prev ${money2(prev.total)}${pctVs(r.total, prev.total)})` : ''}`)
		const bits: string[] = []
		if (r.lpFees != null) bits.push(`LP fees ${money2(r.lpFees)}`)
		if (r.lpRewards != null) bits.push(`LP rewards ${money2(r.lpRewards)}`)
		if (r.vaultRewards != null) bits.push(`Vault rewards ${money2(r.vaultRewards)}`)
		if (r.lending) bits.push(`Lending net ${money2(r.lending.usd)}${r.lending.estimated ? ' est.' : ''}`)
		for (const b of bits) out.push(` • ${b}`)
	}
	const u = unclaimedNow(cur)
	const uPrev = from ? unclaimedNow(from) : null
	out.push(
		`🎁 <b>Unclaimed now: ${money2(u.total)}</b>${uPrev ? `  (${signed(u.total - uPrev.total, 2)} vs ${label === '24h' ? 'yesterday' : 'week ago'})` : ''}`,
	)
	out.push(` • Rewards ${money2(u.rewards)} (LP ${money2(u.lpRewards)} · Vault ${money2(u.vault)} · Lending ${money2(u.lending)})`)
	out.push(` • LP fees ${money2(u.lpFees)}`)
	return out
}

function stateText(p: LpSamplePosition, list: readonly EarningsSample[], now: number): string {
	if (p.band === 'in') return 'in range'
	if (p.band === 'near') return 'near edge'
	const d = outOfRangeForMs(list, p.id, now)
	return `out of range ${p.band === 'below' ? '↓' : '↑'}${d != null ? ` ${dur(d)}` : ''}`
}

export function buildMorningBrief(input: {
	now: number
	walletShort: string
	list: readonly EarningsSample[]
	riskRows: readonly OverviewRiskLite[]
}): string | null {
	const { now, list } = input
	const cur = list[list.length - 1]
	if (!cur) return null
	const s24 = sampleAtOrBefore(list, now - DAY_MS)
	const s48 = sampleAtOrBefore(list, now - 2 * DAY_MS)
	const kyiv = kyivParts(now)
	const out: string[] = []

	out.push(`☀️ <b>SuiLP · ${kyiv.date}, 07:00</b> · ${esc(input.walletShort)}`)
	out.push('')
	out.push(...overallBlock(cur, s24, s48))
	out.push('')
	const netDelta = s24 ? cur.net - s24.net : null
	const pct = s24 && s24.net > 0 && netDelta != null ? ` · ${netDelta >= 0 ? '+' : '−'}${Math.abs((netDelta / s24.net) * 100).toFixed(1)}%` : ''
	out.push(`💰 <b>Total ${money(cur.net)}</b>${netDelta != null ? `  (${signed(netDelta)}${pct} vs yesterday)` : ''}`)
	out.push(deltaLine(` • Wallet   ${money(cur.walletUSD)}{d}`, cur.walletUSD, s24?.walletUSD ?? null))
	out.push(deltaLine(` • LP       ${money(cur.lpUSD)}{d}`, cur.lpUSD, s24?.lpUSD ?? null))
	out.push(deltaLine(` • Lending  ${money(cur.lendingNetUSD)}{d}`, cur.lendingNetUSD, s24?.lendingNetUSD ?? null))

	// LP
	out.push('')
	const earned24 = totalEarnedDelta(s24, cur)
	const earnedYday = totalEarnedDelta(s48, s24)
	out.push(`🌊 <b>LP total ${money(cur.lpUSD)}</b>${s24 ? `  (${signed(cur.lpUSD - s24.lpUSD)} vs yesterday)` : ''}`)
	if (earned24 == null) {
		out.push('Earned 24h: collecting data (first full number in ~24h)')
	} else {
		const chg = earnedYday != null && earnedYday > 0 ? Math.round(((earned24 - earnedYday) / earnedYday) * 100) : null
		const vs = earnedYday != null ? `  (yesterday ${money2(earnedYday)}${chg ? `, ${chg > 0 ? '+' : '−'}${Math.abs(chg)}%` : ''})` : ''
		out.push(`Earned 24h: <b>${money2(earned24)}</b>${vs}`)
	}
	const counted = cur.positions.length
	const inRange = cur.positions.filter((p) => p.band === 'in' || p.band === 'near').length
	out.push(`In range ${inRange} of ${counted}`)

	const rows = cur.positions
		.map((p) => ({ p, d: earnedDelta(s24, cur, p.id), y: earnedDelta(s48, s24, p.id) }))
		.filter((r) => (s24 ? (r.d ?? 0) >= EARN_MIN_USD : false))
		.sort((a, b) => (b.d ?? 0) - (a.d ?? 0))
	if (rows.length) {
		out.push('')
		out.push('Earned by position:')
		for (const r of rows.slice(0, MAX_LP_LINES)) {
			const p = r.p
			out.push(
				`• ${esc(p.protocol)} ${esc(p.pair)}  ${price(p.priceMin)}–${price(p.priceMax)} · ${stateText(p, list, now)}\n` +
					`  +${money2(r.d ?? 0)}${r.y != null ? ` (yday ${money2(r.y)}${trend(r.d ?? 0, r.y).trim() ? ' ' + trend(r.d ?? 0, r.y).trim() : ''})` : ''} · price ${price(p.priceCur)}`,
			)
		}
		if (rows.length > MAX_LP_LINES) out.push(`…and ${rows.length - MAX_LP_LINES} more`)
	}

	// Out-of-range positions that earned nothing still matter.
	const idle = cur.positions.filter((p) => (p.band === 'above' || p.band === 'below') && !rows.some((r) => r.p.id === p.id))
	if (idle.length) {
		out.push('')
		out.push('Out of range, no income:')
		for (const p of idle.slice(0, 5)) out.push(`• ${esc(p.protocol)} ${esc(p.pair)}  ${price(p.priceMin)}–${price(p.priceMax)} · ${stateText(p, list, now)}`)
	}

	// Lending
	if (input.riskRows.length || cur.lending?.length) {
		out.push('')
		out.push(`🏦 <b>Lending ${money(cur.lendingNetUSD)}</b>${s24 ? `  (${signed(cur.lendingNetUSD - s24.lendingNetUSD)} vs yesterday)` : ''}`)
		const lend24 = totalLendingEarned(s24, cur)
		const lendYday = totalLendingEarned(s48, s24)
		if (lend24 == null) {
			out.push('Earned 24h: collecting data')
		} else {
			const chg = lendYday && lendYday.usd > 0 ? Math.round(((lend24.usd - lendYday.usd) / lendYday.usd) * 100) : null
			out.push(
				`Earned 24h: <b>${signed(lend24.usd, 2)}</b>${lend24.estimated ? ' (est.)' : ''}` +
					(lendYday ? `  (yesterday ${signed(lendYday.usd, 2)}${chg ? `, ${chg > 0 ? '+' : '−'}${Math.abs(chg)}%` : ''})` : ''),
			)
		}
		for (const b of cur.lending ?? []) {
			const e = lendingEarned(s24, cur, b.id)
			const y = lendingEarned(s48, s24, b.id)
			const parts = [`• ${esc(b.label)}  net ${money(b.netUSD)}`]
			if (b.apr != null) parts.push(`APR ${b.apr.toFixed(1)}%`)
			out.push(parts.join(' · '))
			if (e) out.push(`  ${signed(e.usd, 2)}${e.estimated ? ' est.' : ''}${y ? ` (yday ${signed(y.usd, 2)}${trend(e.usd, y.usd)})` : ''}`)
		}
		const status: string[] = []
		for (const r of input.riskRows.slice(0, 6)) {
			const label = esc([r.protocolLabel, r.positionLabel].filter(Boolean).join(' · '))
			if (r.stableLoop) {
				const icon = r.pegAlert === 'p0' ? '🚨' : r.pegAlert === 'warning' ? '⚠️' : '✅'
				status.push(`• ${label}  peg ${r.pegRate != null ? r.pegRate.toFixed(4) : '?'} ${icon}`)
			} else if (r.healthFactor != null && Number.isFinite(r.healthFactor)) {
				const hf = r.healthFactor
				const icon = hf < DEFAULT_ALERT_CONFIG.hfCrit ? '🚨' : hf < DEFAULT_ALERT_CONFIG.hfWarn ? '⚠️' : '✅'
				status.push(`• ${label}  HF ${hf.toFixed(2)} ${icon}`)
			}
		}
		if (status.length) out.push('Risk:', ...status)
	}
	return out.join('\n')
}

/** Monday 07:00 Kyiv, after the daily brief. */
export function shouldSendWeekly(now: number, lastWeekKey: string | null): boolean {
	const f = new Intl.DateTimeFormat('en-US', { timeZone: 'Europe/Kyiv', weekday: 'short' }).format(new Date(now))
	const { date, hour } = kyivParts(now)
	return f === 'Mon' && hour >= 7 && hour < 12 && date !== lastWeekKey
}

const WEEK_MS = 7 * DAY_MS

export function buildWeeklyBrief(input: {
	now: number
	walletShort: string
	list: readonly EarningsSample[]
}): string | null {
	const { now, list } = input
	const cur = list[list.length - 1]
	if (!cur) return null
	const gap = 6 * 3600_000
	const w0 = sampleAtOrBefore(list, now - WEEK_MS, gap)
	const w1 = sampleAtOrBefore(list, now - 2 * WEEK_MS, gap)
	const out: string[] = []
	out.push(`📅 <b>SuiLP weekly · to ${kyivParts(now).date}</b> · ${esc(input.walletShort)}`)
	out.push('')
	out.push(...overallBlock(cur, w0, w1, '7d'))

	const r = periodReport(w0, cur)
	if (r?.total != null) out.push(` • Avg per day ${money2(r.total / 7)}`)

	// Day by day (24h windows ending now, 2d ago, …).
	const days: string[] = []
	let best: { d: string; v: number } | null = null
	for (let k = 7; k >= 1; k--) {
		const a = sampleAtOrBefore(list, now - k * DAY_MS, gap)
		const b = sampleAtOrBefore(list, now - (k - 1) * DAY_MS, k === 1 ? gap : gap)
		const rep = periodReport(a, b)
		const date = kyivParts(now - (k - 1) * DAY_MS).date.slice(5)
		if (rep?.total != null) {
			days.push(`${date} ${rep.total.toFixed(1)}`)
			if (!best || rep.total > best.v) best = { d: date, v: rep.total }
		}
	}
	if (days.length) {
		out.push('')
		out.push(`Per day: ${days.join(' · ')}`)
		if (best) out.push(`Best day: ${best.d} ($${best.v.toFixed(2)})`)
	}

	out.push('')
	const netDelta = w0 ? cur.net - w0.net : null
	out.push(`💰 <b>Total ${money(cur.net)}</b>${netDelta != null ? `  (${signed(netDelta)} vs week ago)` : ''}`)
	out.push(` • LP ${money(cur.lpUSD)}${w0 ? ` (${signed(cur.lpUSD - w0.lpUSD)})` : ''} · Lending ${money(cur.lendingNetUSD)}${w0 ? ` (${signed(cur.lendingNetUSD - w0.lendingNetUSD)})` : ''} · Wallet ${money(cur.walletUSD)}`)

	const rows = cur.positions
		.map((p) => ({ p, d: earnedDelta(w0, cur, p.id) }))
		.filter((x) => (x.d ?? 0) >= EARN_MIN_USD)
		.sort((a, b) => (b.d ?? 0) - (a.d ?? 0))
	if (rows.length) {
		out.push('')
		out.push('Top LP (7d):')
		for (const x of rows.slice(0, 3)) out.push(`• ${esc(x.p.protocol)} ${esc(x.p.pair)}  +${money2(x.d ?? 0)}`)
	}
	return out.join('\n')
}
