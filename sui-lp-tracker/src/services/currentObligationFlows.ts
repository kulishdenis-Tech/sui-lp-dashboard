/**
 * Deposits and withdrawals of one Current obligation, from chain events.
 * Current's history API has no rows for the Earn vault markets, and "no rows" read as "deposited 0"
 * turned a whole deposit into earned interest.
 *
 * Events: `deposit::DepositEvent` (deposit_amount, ctoken_amount, total_ctoken_amount) and
 * `withdraw::WithdrawEvent` (withdraw_amount, burn_amount, ctokens_remaining).
 */
import { normalizeSuiAddress } from '@mysten/sui/utils'
import { suiClient } from '@/services/suiClient'
import { CURRENT_EVENT_PKG } from '@/services/currentMultiplyClaims'

const MAX_PAGES = 12
const PAGE_SIZE = 50

export type ObligationFlow = {
	kind: 'deposit' | 'withdraw'
	timestampMs: number
	amountRaw: bigint
	/** Shares (ctokens) minted by a deposit, or burned by a withdrawal. */
	shares: bigint
	/** Shares the obligation holds after this event. */
	sharesAfter: bigint
}

export type ObligationNet = { netRaw: bigint; openedAtMs: number }

type EventLike = { type?: string; parsedJson?: unknown; timestampMs?: string | null }

const typeKey = (t: string) => t.trim().replace(/^0x/i, '').toLowerCase()

function normId(id: string): string {
	try {
		return normalizeSuiAddress(id)
	} catch {
		return id.trim().toLowerCase()
	}
}

function big(v: unknown): bigint | null {
	return typeof v === 'string' && /^\d+$/.test(v) ? BigInt(v) : null
}

export function parseObligationFlow(event: EventLike, obligationId: string, coinType: string): ObligationFlow | null {
	const j = event.parsedJson != null && typeof event.parsedJson === 'object' ? (event.parsedJson as Record<string, unknown>) : null
	if (!j || typeof j.obligation !== 'string' || normId(j.obligation) !== normId(obligationId)) return null
	const ts = Number(event.timestampMs ?? Number.NaN)
	if (!Number.isFinite(ts)) return null
	if (event.type?.endsWith('::deposit::DepositEvent')) {
		if (typeKey(String(j.deposit_asset ?? '')) !== typeKey(coinType)) return null
		const amountRaw = big(j.deposit_amount)
		const shares = big(j.ctoken_amount)
		const sharesAfter = big(j.total_ctoken_amount)
		if (amountRaw == null || shares == null || sharesAfter == null) return null
		return { kind: 'deposit', timestampMs: ts, amountRaw, shares, sharesAfter }
	}
	if (event.type?.endsWith('::withdraw::WithdrawEvent')) {
		if (typeKey(String(j.withdraw_asset ?? '')) !== typeKey(coinType)) return null
		const amountRaw = big(j.withdraw_amount)
		const shares = big(j.burn_amount)
		const sharesAfter = big(j.ctokens_remaining)
		if (amountRaw == null || shares == null || sharesAfter == null) return null
		return { kind: 'withdraw', timestampMs: ts, amountRaw, shares, sharesAfter }
	}
	return null
}

/** The deposit that opened the current position: before it the obligation held no shares. */
const opensPosition = (f: ObligationFlow) => f.kind === 'deposit' && f.sharesAfter === f.shares

/**
 * Net deposit since the position was opened. Null unless the events reach back to the opening deposit,
 * follow each other share by share and end at the shares held now: a missing event must not become income.
 */
export function netFromFlows(flows: readonly ObligationFlow[], sharesNow: bigint): ObligationNet | null {
	const asc = [...flows].sort((a, b) => a.timestampMs - b.timestampMs)
	if (asc[asc.length - 1]?.sharesAfter !== sharesNow) return null
	let start = -1
	for (let i = asc.length - 1; i >= 0; i--) {
		if (opensPosition(asc[i]!)) {
			start = i
			break
		}
	}
	if (start < 0) return null
	let netRaw = 0n
	let held = 0n
	for (const f of asc.slice(start)) {
		held += f.kind === 'deposit' ? f.shares : -f.shares
		if (held !== f.sharesAfter) return null
		netRaw += f.kind === 'deposit' ? f.amountRaw : -f.amountRaw
	}
	return { netRaw, openedAtMs: asc[start]!.timestampMs }
}

async function scan(
	owner: string,
	struct: 'deposit::DepositEvent' | 'withdraw::WithdrawEvent',
	obligationId: string,
	coinType: string,
	stop: (f: ObligationFlow | null, timestampMs: number) => boolean,
): Promise<ObligationFlow[]> {
	const out: ObligationFlow[] = []
	let cursor: string | undefined
	for (let page = 0; page < MAX_PAGES; page++) {
		const res = await suiClient.queryEvents({
			query: { SenderAndMoveEventType: { sender: owner, type: `${CURRENT_EVENT_PKG}::${struct}` } } as never,
			cursor: cursor as unknown as { txDigest: string; eventSeq: string } | undefined,
			limit: PAGE_SIZE,
			order: 'descending',
		})
		for (const event of res.data) {
			const f = parseObligationFlow(event as EventLike, obligationId, coinType)
			if (f) out.push(f)
			if (stop(f, Number(event.timestampMs ?? Number.NaN))) return out
		}
		const next = res.nextCursor as unknown as string | null | undefined
		if (!res.hasNextPage || !next) break
		cursor = next
	}
	return out
}

/** A position's history changes only together with its shares, so one verified answer holds until then. */
const verified = new Map<string, ObligationNet>()

export function clearObligationFlowCache(): void {
	verified.clear()
}

export async function readObligationNet(
	owner: string,
	obligationId: string,
	coinType: string,
	sharesNow: bigint,
): Promise<ObligationNet | null> {
	const key = `${normId(obligationId)}|${typeKey(coinType)}|${sharesNow}`
	const hit = verified.get(key)
	if (hit) return hit
	const deposits = await scan(owner, 'deposit::DepositEvent', obligationId, coinType, (f) => f != null && opensPosition(f))
	const opened = deposits.find(opensPosition)
	if (!opened) return null
	const withdrawals = await scan(owner, 'withdraw::WithdrawEvent', obligationId, coinType, (_f, ts) => ts < opened.timestampMs)
	const net = netFromFlows([...deposits, ...withdrawals], sharesNow)
	if (net) verified.set(key, net)
	return net
}
