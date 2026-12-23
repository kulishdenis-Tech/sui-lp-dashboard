/**
 * Protocols whose events need more than one record to read: Bluefin (no coin types on the event),
 * Navi (coin type sits on the pool event), AlphaLend (one generic envelope) and Current Multiply.
 * Every package below was read from the wallets' own transactions.
 */
import { NATIVE_SUI_COIN_TYPE, normalizeCoinTypeForMatch } from '@/utils/suiCoinType'
import { addr, amt, coinName, eventActor, intString, objectIdsFrom, parseType, type Parsed, type TypeRef } from '@/services/activity/activityParse'
import type { ActionAmount, ActivityKind, ActivityLeg, RawActivityEvent, WalletChange } from '@/services/activity/activityModel'

const BLUEFIN = addr('0x3492c874c1e3b3e2984e8c41b589e642d4d0a5d6459e5a9cfc2d52fd7c89c267')
const NAVI = addr('0x1e4a13a0494d5facdbe8473e74127b838c2d446ecec0ce262e2eddafa77259cb')
const ALPHALEND = addr('0xd631cd66138909636fc3f73ed75820d0c5b76332d1644608ed1c85ea2b8219b4')
const LEVERAGE = addr('0x042a1a418bf977d5306aa783288eebbc2e3ca9200b533fba7feda521e60d199e')

type Json = Record<string, unknown>

/** What the wallet itself gained or lost per coin, with the network fee taken out of SUI. */
export function walletFlows(changes: WalletChange[], feePaidByWallet: boolean, netFeeRaw: string | null): Map<string, bigint> {
	const flows = new Map<string, bigint>()
	for (const c of changes) {
		const coin = normalizeCoinTypeForMatch(c.coinType)
		flows.set(coin, (flows.get(coin) ?? 0n) + BigInt(c.amountRaw))
	}
	const sui = flows.get(NATIVE_SUI_COIN_TYPE)
	if (sui != null && feePaidByWallet && netFeeRaw != null) flows.set(NATIVE_SUI_COIN_TYPE, sui + BigInt(netFeeRaw))
	for (const [coin, amount] of flows) if (amount === 0n) flows.delete(coin)
	return flows
}

const BLUEFIN_KINDS: Record<string, ActivityKind> = {
	LiquidityProvided: 'add_liquidity',
	LiquidityRemoved: 'withdraw_liquidity',
	PositionClosed: 'close_position',
	UserFeeCollected: 'collect_fees',
	UserRewardCollected: 'claim_rewards',
	AssetSwap: 'swap',
	FlashSwap: 'swap',
}

export function parseBluefin(t: TypeRef, json: Json, event: RawActivityEvent): Parsed | null {
	if (t.pkg !== BLUEFIN || t.module !== 'events') return null
	const kind = BLUEFIN_KINDS[t.struct]
	if (!kind) return null
	const base = { kind, protocol: 'Bluefin', objectIds: objectIdsFrom(event), actor: eventActor(json) }
	if (kind === 'close_position') return { ...base, amounts: [], partial: false, reasons: [] }
	if (kind === 'claim_rewards') {
		const raw = intString(json.reward_amount)
		const coin = coinName(json.reward_type)
		const partial = raw == null || !coin
		return {
			...base,
			amounts: raw != null ? [amt(coin, raw, 'reward_amount', 'raw_coin')] : [],
			partial,
			reasons: partial ? ['reward amount incomplete'] : [],
		}
	}
	const keys = kind === 'swap' ? ['amount_in', 'amount_out'] : ['coin_a_amount', 'coin_b_amount']
	const amounts: ActionAmount[] = []
	for (const key of keys) {
		const raw = intString(json[key])
		if (raw != null) amounts.push(amt('', raw, key, 'raw_coin'))
	}
	return {
		...base,
		amounts,
		partial: true,
		reasons: [kind === 'swap' ? 'swap coin types incomplete' : 'event coin amounts incomplete'],
	}
}

/**
 * Bluefin events carry two amounts and no coin types. The wallet's own balance change settles which
 * coin is which, but only when the sums match to the last unit; otherwise the amounts stay untyped.
 */
export function typeBluefinPairs(legs: ActivityLeg[], flows: Map<string, bigint>): void {
	const bluefin = legs.filter((l) => l.protocol === 'Bluefin')
	const pairs = bluefin.filter((l) => l.actionAmounts.some((a) => a.role === 'coin_a_amount' || a.role === 'coin_b_amount'))
	if (pairs.length === 0 || legs.some((l) => l.kind === 'swap')) return
	const rest = new Map(flows)
	for (const leg of legs) {
		if (leg.kind !== 'claim_rewards') continue
		for (const a of leg.actionAmounts) {
			if (a.coinType && a.amountRaw != null) rest.set(a.coinType, (rest.get(a.coinType) ?? 0n) - BigInt(a.amountRaw))
		}
	}
	const sum = (role: string) => pairs.reduce((s, leg) => {
		const raw = leg.actionAmounts.find((a) => a.role === role)?.amountRaw
		return raw == null ? s : s + (leg.kind === 'add_liquidity' ? -BigInt(raw) : BigInt(raw))
	}, 0n)
	const coinOf = (total: bigint) => {
		const hits = [...rest].filter(([, v]) => v === total).map(([coin]) => coin)
		return total !== 0n && hits.length === 1 ? hits[0]! : ''
	}
	const [a, b] = [coinOf(sum('coin_a_amount')), coinOf(sum('coin_b_amount'))]
	if (a && a === b) return
	for (const leg of pairs) {
		for (const x of leg.actionAmounts) x.coinType = x.role === 'coin_a_amount' ? a : b
		// A zero side says nothing about which coin it is and nothing moved in it.
		if (leg.actionAmounts.every((x) => x.coinType || x.amountRaw === '0')) {
			leg.completeness = 'complete'
			leg.reasons = []
		}
	}
}

const NAVI_KINDS: Record<string, { kind: ActivityKind; pool: string }> = {
	DepositEvent: { kind: 'supply', pool: 'PoolDeposit' },
	WithdrawEvent: { kind: 'withdraw', pool: 'PoolWithdraw' },
	BorrowEvent: { kind: 'borrow', pool: 'PoolWithdraw' },
	RepayEvent: { kind: 'repay', pool: 'PoolDeposit' },
}

export function parseNavi(t: TypeRef, json: Json, event: RawActivityEvent, txEvents: RawActivityEvent[]): Parsed | null {
	if (t.pkg !== NAVI || t.module !== 'event') return null
	const actor = addr(typeof json.user === 'string' ? json.user : null) ?? eventActor(json)
	if (t.struct === 'RewardClaimed') {
		const raw = intString(json.total_claimed)
		const coin = coinName(json.coin_type)
		const partial = raw == null || !coin
		return {
			kind: 'claim_rewards',
			protocol: 'Navi',
			amounts: raw != null ? [amt(coin, raw, 'reward_amount', 'raw_coin')] : [],
			partial,
			reasons: partial ? ['reward amount incomplete'] : [],
			objectIds: [],
			actor,
		}
	}
	const rule = NAVI_KINDS[t.struct]
	if (!rule) return null
	const raw = intString(json.amount)
	const pools = txEvents.filter((e) => {
		const p = parseType(e.type)
		return p.pkg === NAVI && p.struct === rule.pool && !!e.json && typeof e.json === 'object'
	}).map((e) => e.json as Json)
	const exact = pools.filter((p) => intString(p.amount) === raw)
	const coins = new Set((exact.length ? exact : pools).map((p) => coinName(p.pool)))
	const coin = coins.size === 1 ? [...coins][0]! : ''
	const partial = raw == null || !coin
	return {
		kind: rule.kind,
		protocol: 'Navi',
		amounts: raw != null ? [amt(coin, raw, 'amount', 'raw_coin')] : [],
		partial,
		reasons: partial ? ['lending amount incomplete'] : [],
		objectIds: objectIdsFrom(event),
		actor,
	}
}

const ALPHALEND_KINDS: Record<string, { kind: ActivityKind; key: string }> = {
	DepositEvent: { kind: 'supply', key: 'deposit_amount' },
	WithdrawEvent: { kind: 'withdraw', key: 'withdraw_amount' },
	BorrowEvent: { kind: 'borrow', key: 'borrow_amount' },
	RepayEvent: { kind: 'repay', key: 'repay_amount' },
	CollectRewardsEvent: { kind: 'claim_rewards', key: 'reward_amount' },
}

export function parseAlphaLend(t: TypeRef, json: Json): Parsed | null {
	if (t.pkg !== ALPHALEND || t.module !== 'events' || t.struct !== 'Event') return null
	const inner = parseType(t.typeArgs[0] ?? '')
	const rule = inner.pkg === ALPHALEND && inner.module === 'alpha_lending' ? ALPHALEND_KINDS[inner.struct] : undefined
	const body = json.event && typeof json.event === 'object' ? (json.event as Json) : null
	if (!rule || !body) return null
	const raw = intString(body[rule.key])
	const coin = coinName(rule.kind === 'claim_rewards' ? body.reward_type : body.cointype)
	const partial = raw == null || !coin
	return {
		kind: rule.kind,
		protocol: 'AlphaLend',
		amounts: raw != null ? [amt(coin, raw, rule.key, 'raw_coin')] : [],
		partial,
		reasons: partial ? ['lending amount incomplete'] : [],
		objectIds: typeof body.position_id === 'string' ? [body.position_id] : [],
		actor: null,
	}
}

/** Current Multiply names its own operation. The coins it moved are in the supply and borrow legs. */
export function parseMultiply(t: TypeRef, json: Json, txEvents: RawActivityEvent[]): Parsed | null {
	if (t.pkg !== LEVERAGE) return null
	let kind: ActivityKind | null = null
	if (t.struct === 'NewSwapBorrowEvent' || t.struct === 'NewBorrowSwapEvent') {
		const created = txEvents.some((e) => {
			const o = parseType(e.type)
			return o.pkg === LEVERAGE && o.struct === 'LeverageObligationCreatedEvent'
		})
		kind = created ? 'multiply_open' : 'multiply_increase'
	} else if (t.struct === 'NewReduceEvent') {
		kind = 'multiply_reduce'
	}
	if (!kind) return null
	return {
		kind,
		protocol: 'Current',
		amounts: [],
		partial: false,
		reasons: [],
		objectIds: typeof json.leverage_owner_cap === 'string' ? [json.leverage_owner_cap] : [],
		actor: null,
	}
}

/**
 * An aggregator route with no verified pool on the way is still a swap when the wallet paid exactly
 * one coin and got exactly one other: the amounts are the wallet's own, not the event's.
 */
export function swapByFlows(events: RawActivityEvent[], flows: Map<string, bigint>): ActionAmount[] | null {
	if (!events.some((e) => /swap/i.test(parseType(e.type).struct))) return null
	const out = [...flows].filter(([, v]) => v < 0n)
	const inn = [...flows].filter(([, v]) => v > 0n)
	if (out.length !== 1 || inn.length !== 1) return null
	return [
		amt(out[0]![0], (-out[0]![1]).toString(), 'amount_in', 'raw_coin', 'out'),
		amt(inn[0]![0], inn[0]![1].toString(), 'amount_out', 'raw_coin', 'in'),
	]
}

const PRICE_STRUCT = /^(\w*Price\w*(Updat|Feed)\w*|SecondaryCheckUpdated|TemporalNumericValueFeedUpdateEvent|NaviHealthFactorVerified|PoolTickUpdate)$/
/** Bookkeeping a recognized action always emits next to itself. */
const SIDE_STRUCT = new Set([
	'OpenPositionEvent', 'PositionOpened', 'PoolDeposit', 'PoolWithdraw', 'StateUpdated', 'FundUpdated',
])

/** Oracle refreshes and bookkeeping next to a recognized action are not a second, unknown action. */
export function isSideEvent(t: TypeRef, legs: ActivityLeg[]): boolean {
	if (legs.length === 0) return false
	if (PRICE_STRUCT.test(t.struct) || SIDE_STRUCT.has(t.struct)) return true
	if (t.pkg === ALPHALEND) return /Update|Refresh|FeeEarned|PositionCreate/.test(parseType(t.typeArgs[0] ?? '').struct)
	if (t.pkg === LEVERAGE) return true
	if (t.module === 'flash_loan' && legs.some((l) => l.kind.startsWith('multiply_'))) return true
	return /swap|^Pay$/i.test(t.struct) && legs.some((l) => l.kind === 'swap')
}

const RANK: Partial<Record<ActivityKind, number>> = {
	multiply_open: 0, multiply_increase: 0, multiply_reduce: 0, multiply_close: 0,
	close_position: 1,
	collect_fees: 3, claim_rewards: 3, swap: 3,
	contract_interaction: 4, object_change: 4,
}

/** The name of the whole transaction: closing a position also collects fees, but it is a close. */
export function primaryKindOf(legs: ActivityLeg[]): ActivityKind {
	let best: ActivityLeg | undefined
	for (const leg of legs) if (!best || (RANK[leg.kind] ?? 2) < (RANK[best.kind] ?? 2)) best = leg
	return best?.kind ?? 'contract_interaction'
}
