/**
 * What a closed position's own events can and cannot prove in USD.
 * A deposit or a withdrawal without a price is unknown, not $0: counted as zero it turned the whole
 * withdrawal into profit (or the whole deposit into a loss).
 */
type EventLike = {
	type?: unknown
	tokenAAmount?: unknown
	tokenBAmount?: unknown
	valueUsdA?: unknown
	valueUsdB?: unknown
	totalValueUSD?: unknown
}

const positive = (v: unknown): boolean => typeof v === 'number' && Number.isFinite(v) && v > 0

/** Tokens moved and at least one side of them has no dollar value. */
export function isUnpricedLiquidityEvent(e: EventLike): boolean {
	const [a, b] = [positive(e.tokenAAmount), positive(e.tokenBAmount)]
	if (!a && !b) return false
	if (!positive(e.totalValueUSD)) return true
	const [ua, ub] = [positive(e.valueUsdA), positive(e.valueUsdB)]
	// Only the total is stored: it covers both sides.
	if (!ua && !ub) return false
	return (a && !ua) || (b && !ub)
}

export type ClosedUsdGaps = {
	/** Entry capital is unknown: no deposit on record, or one without a price. */
	deposit: boolean
	/** Exit value is unknown: no withdrawal on record, or one without a price. */
	exit: boolean
}

export function closedUsdGaps(events: readonly EventLike[]): ClosedUsdGaps {
	const moved = (type: string) =>
		events.filter((e) => e.type === type && (positive(e.tokenAAmount) || positive(e.tokenBAmount)))
	const gap = (rows: EventLike[]) => rows.length === 0 || rows.some(isUnpricedLiquidityEvent)
	return { deposit: gap(moved('add_liquidity')), exit: gap(moved('remove_liquidity')) }
}

/** Collected fees and rewards. Unknown when something was collected and none of it has a price. */
export function closedFeesUsd(
	events: readonly (EventLike & { feeAmountA?: unknown; feeAmountB?: unknown; rewardAmount?: unknown })[],
): number {
	let sum = 0
	let unpriced = false
	for (const e of events) {
		if (e.type !== 'collect_fee' && e.type !== 'collect_reward') continue
		if (positive(e.totalValueUSD)) sum += e.totalValueUSD as number
		else if (positive(e.feeAmountA) || positive(e.feeAmountB) || positive(e.rewardAmount)) unpriced = true
	}
	return sum === 0 && unpriced ? Number.NaN : sum
}
