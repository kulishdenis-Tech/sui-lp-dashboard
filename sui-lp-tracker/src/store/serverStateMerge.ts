/**
 * Server state → rows on screen. Live values always come from the server; the history part (deposits,
 * claims, PnL) comes from whichever side has seen the later events: the server learns about a claim from
 * its 15-min history sync, while this browser may have scanned it a moment ago.
 */
import { LP_PARSED_EVENT_PROTOCOLS, maxLpEventTs } from '@/services/lpHistoryDelta'
import type { OpenPosition, PositionEvent } from '@/types'

type EventsById = Record<string, PositionEvent[]>

const HISTORY_FIELDS = [
	'depositedUSD', 'pnlUSD', 'pnlPct', 'openedAt', 'daysOpen', 'lifetimeEarningsUSD', 'vsHodlDeltaUSD',
	'aprEstimatePct', 'historyPartial', 'feesClaimedUSD', 'rewardsClaimedUSD', 'fees24hUSD', 'fees7dUSD',
	'priceEffectUSD', 'ilUSD', 'realizedPnlUSD', 'hodlTokenAAmount', 'hodlTokenBAmount',
	'hodlBasketUsdAtHorizon', 'horizonPriceA_USD', 'horizonPriceB_USD',
] as const satisfies readonly (keyof OpenPosition)[]

const known = (n: number | null | undefined): n is number => typeof n === 'number' && Number.isFinite(n)

export function hasHistory(p: OpenPosition): boolean {
	return known(p.depositedUSD)
}

/** LP whose history can be read from events (vaults have their own accounting). */
export function expectsHistory(p: OpenPosition): boolean {
	return LP_PARSED_EVENT_PROTOCOLS.has(p.protocol) && p.cetusVault == null
}

const liveUsd = (p: OpenPosition) =>
	(known(p.currentValueUSD) ? p.currentValueUSD : 0) +
	(known(p.unclaimedFeeUSD) ? p.unclaimedFeeUSD : 0) +
	(known(p.unclaimedRewardUSD) ? p.unclaimedRewardUSD : 0)

/** Local history on fresh server values. PnL moves with the value. */
function withLocalHistory(server: OpenPosition, local: OpenPosition): OpenPosition {
	const out: OpenPosition = { ...server }
	for (const k of HISTORY_FIELDS) (out as unknown as Record<string, unknown>)[k] = local[k]
	const move = liveUsd(server) - liveUsd(local)
	if (known(local.pnlUSD)) {
		out.pnlUSD = local.pnlUSD + move
		if (known(local.depositedUSD) && local.depositedUSD > 0) out.pnlPct = (out.pnlUSD / local.depositedUSD) * 100
	}
	return out
}

export function mergeServerPositions(input: {
	server: readonly OpenPosition[]
	serverEvents: EventsById
	local: readonly OpenPosition[]
	localEvents: EventsById
}): { positions: OpenPosition[]; events: EventsById } {
	const localById = new Map(input.local.map((p) => [p.id, p]))
	const events: EventsById = {}
	const positions = input.server.map((s) => {
		if (!expectsHistory(s)) return s
		const l = localById.get(s.id)
		const se = input.serverEvents[s.id] ?? []
		const le = input.localEvents[s.id] ?? []
		const localIsNewer = (maxLpEventTs(le) ?? 0) > (maxLpEventTs(se) ?? 0)
		if (l && hasHistory(l) && (localIsNewer || !hasHistory(s))) {
			if (le.length > 0) events[s.id] = le
			return withLocalHistory(s, l)
		}
		if (se.length > 0) events[s.id] = se
		return s
	})
	return { positions, events }
}

/** Positions neither side has history for (just opened, or the history sync has not run yet). */
export function positionsMissingHistory(positions: readonly OpenPosition[]): OpenPosition[] {
	return positions.filter((p) => expectsHistory(p) && !hasHistory(p))
}
