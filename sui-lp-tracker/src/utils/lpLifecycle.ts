import type { OpenPosition } from '@/types'

/**
 * Parse on-chain liquidity raw string.
 * - `zero` — confirmed u128 0 (Empty candidate)
 * - `positive` — confirmed > 0
 * - `unknown` — missing / non-decimal — never treat as Empty
 */
export function liquidityRawState(
	liquidity: string | null | undefined,
): 'zero' | 'positive' | 'unknown' {
	if (liquidity == null || liquidity === '') return 'unknown'
	if (!/^\d+$/.test(liquidity)) return 'unknown'
	try {
		return BigInt(liquidity) === 0n ? 'zero' : 'positive'
	} catch {
		return 'unknown'
	}
}

/** True only when raw liquidity is a confirmed decimal zero. */
export function isZeroLiquidity(liquidity: string | null | undefined): boolean {
	return liquidityRawState(liquidity) === 'zero'
}

export function isUnknownLiquidity(liquidity: string | null | undefined): boolean {
	return liquidityRawState(liquidity) === 'unknown'
}

/**
 * Empty = position NFT still owned, principal liquidity is confirmed zero.
 * Not the same as Closed (object burned / confirmed close event).
 * Unknown / malformed liquidity is not Empty.
 * A confirmed zero beats a stale `active` lifecycle stamp so the row
 * stays out of the active-LP denominator.
 */
export function isEmptyLpPosition(
	p: Pick<OpenPosition, 'liquidity' | 'lifecycleStatus'>,
): boolean {
	if (liquidityRawState(p.liquidity) === 'zero') return true
	return p.lifecycleStatus === 'empty'
}

/**
 * Cetus recovery certificate (May 2025 incident): emptied by Cetus, stays in the wallet and cannot be
 * burned. It is listed under Closed, so it is not an "empty position" the user could act on.
 */
export function isCompensationCertificate(
	p: Pick<OpenPosition, 'protocol' | 'cetusCloseLocked' | 'liquidity' | 'lifecycleStatus'>,
): boolean {
	return p.protocol === 'cetus' && p.cetusCloseLocked === true && isEmptyLpPosition(p)
}

export function resolveLifecycleStatus(liquidity: string): 'active' | 'empty' | 'unknown' {
	const s = liquidityRawState(liquidity)
	if (s === 'zero') return 'empty'
	if (s === 'positive') return 'active'
	return 'unknown'
}

/** Unclaimed fee/reward value that must stay visible even when principal is $0. */
export function emptyPositionClaimableUsd(
	p: Pick<OpenPosition, 'unclaimedFeeUSD' | 'unclaimedRewardUSD'>,
): number {
	const f = Number.isFinite(p.unclaimedFeeUSD) ? p.unclaimedFeeUSD : 0
	const r = Number.isFinite(p.unclaimedRewardUSD) ? p.unclaimedRewardUSD : 0
	return Math.max(0, f) + Math.max(0, r)
}

/**
 * Resolve position range status with lifecycle awareness.
 * A position with zero liquidity must show as 'out_of_range' regardless of tick position.
 */
export function resolveRangeStatus(
	priceInRange: boolean,
	lifecycleStatus: 'active' | 'empty' | 'unknown',
): 'in_range' | 'out_of_range' {
	if (lifecycleStatus === 'empty') return 'out_of_range'
	return priceInRange ? 'in_range' : 'out_of_range'
}
