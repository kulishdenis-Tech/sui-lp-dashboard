/**
 * History of a position opened minutes ago, before the server's 15-min sync has stored it.
 * All its events are among the wallet's latest ones, so one short read (1–6 requests) is enough;
 * the full per-protocol scan would take about a hundred.
 */
import { normalizeSuiAddress } from '@mysten/sui/utils'
import { enrichBluefinOpenPositionWithEvents } from '@/services/enrichment'
import { hydrateCetusRewardAmounts, isCetusLpEventType, parseCetusEvents } from '@/services/cetusLpEvents'
import { displayOrientation } from '@/services/cetusOpenEnrichment'
import { parseEventFromSui } from '@/services/eventParser'
import { parseMomentumEventFromSui } from '@/services/momentumLpEvents'
import { recentWalletEvents, type ChainEventPageRow } from '@/services/querySenderMoveEvents'
import type { OpenPosition, PositionEvent } from '@/types'

const LOOK_BACK_SEC = 7 * 86_400

function eventsOf(p: OpenPosition, rows: readonly ChainEventPageRow[]): PositionEvent[] {
	const id = normalizeSuiAddress(p.id)
	const cetus = p.protocol === 'cetus'
	const decA = (cetus ? p.cetusOriginalDecimalsA : null) ?? p.tokenADecimals
	const decB = (cetus ? p.cetusOriginalDecimalsB : null) ?? p.tokenBDecimals
	const byId = new Map<string, PositionEvent>()
	for (const row of rows) {
		const tsSec = Math.floor(Number(row.timestampMs) / 1000)
		const parsed = cetus
			? isCetusLpEventType(row.type)
				? parseCetusEvents(row, row.id.txDigest, tsSec, id, decA, decB)
				: []
			: [(p.protocol === 'momentum' ? parseMomentumEventFromSui : parseEventFromSui)(row, row.id.txDigest, tsSec, id, decA, decB)]
		for (const ev of parsed) if (ev) byId.set(ev.id, ev)
	}
	return [...byId.values()].sort((a, b) => a.timestamp - b.timestamp)
}

export async function readNewPositionHistory(
	wallet: string,
	positions: readonly OpenPosition[],
): Promise<Array<{ id: string; merged: Partial<OpenPosition>; events: PositionEvent[] }>> {
	const rows = await recentWalletEvents(wallet, Math.floor(Date.now() / 1000) - LOOK_BACK_SEC)
	if (!rows) return []
	const out: Array<{ id: string; merged: Partial<OpenPosition>; events: PositionEvent[] }> = []
	for (const p of positions) {
		let events = eventsOf(p, rows)
		// Without the deposit the position is older than this window: a cost basis from its tail would be wrong.
		if (!events.some((e) => e.type === 'add_liquidity')) continue
		if (p.protocol === 'cetus') {
			await hydrateCetusRewardAmounts(events)
			events = displayOrientation(p, events)
		}
		const r = await enrichBluefinOpenPositionWithEvents(p, events, false)
		out.push({ id: p.id, merged: r.merged, events: r.events })
	}
	return out
}
