import { sampleAtOrBefore, type EarningsSample } from '@/services/server/earningsLog'
import { totalEarnedDelta, totalLendingEarned } from '@/services/server/earningsLog'
import { unclaimedNow } from '@/services/server/earningsReport'

const DAY_MS = 86_400_000

export type WidgetPayload = {
	v: 1
	/** Sample time (ms) — the widget shows how old the data is. */
	updatedAt: number
	net: number
	/** Value change vs ~24 h ago; null when there is not enough history. */
	delta24: { abs: number; pct: number } | null
	/** Lowest lending health factor across books (null when nothing is borrowed). */
	minHf: { label: string; hf: number } | null
	lp: { total: number; out: number; near: number }
	unclaimed: number
	/** Income over the last 24 h (LP fees + rewards + vault + lending), null when unknown. */
	earned24: number | null
}

const r2 = (n: number) => Math.round(n * 100) / 100

export function buildWidgetPayload(list: readonly EarningsSample[], now: number): WidgetPayload | null {
	const last = list[list.length - 1]
	if (!last || !Number.isFinite(last.net)) return null
	const prev = sampleAtOrBefore(list, now - DAY_MS)

	const delta24 =
		prev && prev.net > 0 && prev.ts < last.ts
			? { abs: r2(last.net - prev.net), pct: r2(((last.net - prev.net) / prev.net) * 100) }
			: null

	let minHf: WidgetPayload['minHf'] = null
	for (const b of last.lending ?? []) {
		if (b.hf == null || !Number.isFinite(b.hf) || !(b.borrowed > 0)) continue
		if (!minHf || b.hf < minHf.hf) minHf = { label: b.label, hf: r2(b.hf) }
	}

	let out = 0
	let near = 0
	for (const p of last.positions) {
		if (p.band === 'above' || p.band === 'below') out++
		else if (p.band === 'near') near++
	}

	let earned24: number | null = null
	if (prev && prev.ts < last.ts) {
		const lp = totalEarnedDelta(prev, last)
		const lend = totalLendingEarned(prev, last)
		if (lp != null || lend != null) earned24 = r2((lp ?? 0) + (lend?.usd ?? 0))
	}

	return {
		v: 1,
		updatedAt: last.ts,
		net: r2(last.net),
		delta24,
		minHf,
		lp: { total: last.positions.length, out, near },
		unclaimed: r2(unclaimedNow(last).total),
		earned24,
	}
}
