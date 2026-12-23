/**
 * Period earnings report over two log samples: LP fees / rewards, vault rewards, lending net,
 * and unclaimed rewards now. Shared by the daily and weekly Telegram briefs.
 */
import {
	earnedDelta,
	rewardCoinsDelta,
	totalLendingEarned,
	type EarningsSample,
	type LendingEarned,
} from '@/services/server/earningsLog'

export type PeriodReport = {
	total: number | null
	lpFees: number | null
	lpRewards: number | null
	vaultRewards: number | null
	lending: LendingEarned | null
}

export type UnclaimedNow = { lpRewards: number; lpFees: number; vault: number; lending: number; rewards: number; total: number }

/**
 * Fee/reward split of one position's period earnings. Without a claim in the period it is exact
 * (unclaimed increments); with a claim the claimed part is attributed by the pre-claim unclaimed mix.
 */
function splitPosition(from: EarningsSample, to: EarningsSample, id: string): { fees: number; rewards: number } | null {
	const total = earnedDelta(from, to, id)
	if (total == null) return null
	const a = from.positions.find((p) => p.id === id)
	const b = to.positions.find((p) => p.id === id)
	if (!a || !b || a.uF == null || a.uR == null || b.uF == null || b.uR == null) return { fees: total, rewards: 0 }
	// Accrual = change in unclaimed + what was claimed (claimed amount split by the pre-claim mix).
	const claimedDelta = a.hist === b.hist ? Math.max(0, (b.claimed ?? 0) - (a.claimed ?? 0)) : 0
	const prev = a.uF + a.uR
	const fShare = claimedDelta > 0.005 && prev > 0 ? a.uF / prev : 1
	const fees = Math.max(0, b.uF - a.uF + claimedDelta * fShare)
	const rewards = Math.max(0, b.uR - a.uR + claimedDelta * (1 - fShare))
	const sum = fees + rewards
	return sum > 0 ? { fees: (fees / sum) * total, rewards: (rewards / sum) * total } : { fees: total, rewards: 0 }
}

/** A coin balance moving more than this per interval is a deposit/withdraw/rebalance, not interest. */
const FLOW_SHARE = 0.002

/**
 * Vault income between two snapshots: rewards (claimed + unclaimed, never negative) and, for leveraged
 * vaults, interest = collateral coins gained − debt coins gained, at the later snapshot's prices.
 * Lending vaults add the interest on the deposit.
 * An interval where a balance jumps (rebalance, top-up, trigger) contributes rewards only.
 */
export function vaultEarned(from: EarningsSample, to: EarningsSample): number | null {
	if (!from.vaults || !to.vaults) return null
	let sum = 0
	let any = false
	for (const v of to.vaults) {
		const a = from.vaults.find((x) => x.id === v.id)
		if (!a) continue
		if (a.rwTok && v.rwTok && a.claimed != null && v.claimed != null) {
			// Rewards in coins at this snapshot's prices + claimed in between.
			sum += rewardCoinsDelta(a.rwTok, v.rwTok, a.claimed, v.claimed)
			any = true
		} else if (a.pending != null && v.pending != null) {
			sum += Math.max(0, v.pending + (v.claimed ?? 0) - (a.pending + (a.claimed ?? 0)))
			any = true
		}
		if (a.coll && v.coll && a.debt && v.debt) {
			const dc = v.coll[0] - a.coll[0]
			const dd = v.debt[0] - a.debt[0]
			const flow = Math.abs(dc) > Math.abs(a.coll[0]) * FLOW_SHARE || Math.abs(dd) > Math.abs(a.debt[0]) * FLOW_SHARE
			if (!flow) {
				sum += dc * v.coll[1] - dd * v.debt[1]
				any = true
			}
		}
		// Interest only grows; less than before means the vault was emptied and opened again.
		if (a.int && v.int && v.int[0] >= a.int[0]) {
			sum += (v.int[0] - a.int[0]) * v.int[1]
			any = true
		}
	}
	return any ? sum : null
}

export function periodReport(from: EarningsSample | null, to: EarningsSample | null): PeriodReport | null {
	if (!from || !to) return null
	let fees = 0
	let rewards = 0
	let lpAny = false
	for (const p of to.positions) {
		const s = splitPosition(from, to, p.id)
		if (!s) continue
		fees += s.fees
		rewards += s.rewards
		lpAny = true
	}
	const vault = vaultEarned(from, to)
	const lending = totalLendingEarned(from, to)
	if (!lpAny && vault == null && !lending) return null
	return {
		total: (lpAny ? fees + rewards : 0) + (vault ?? 0) + (lending?.usd ?? 0),
		lpFees: lpAny ? fees : null,
		lpRewards: lpAny ? rewards : null,
		vaultRewards: vault,
		lending,
	}
}

export function unclaimedNow(s: EarningsSample): UnclaimedNow {
	const lpRewards = s.positions.reduce((a, p) => a + (p.uR ?? 0), 0)
	const lpFees = s.positions.reduce((a, p) => a + (p.uF ?? 0), 0)
	const vault = (s.vaults ?? []).reduce((a, v) => a + (v.pending ?? 0), 0)
	const lending = (s.lending ?? []).reduce((a, b) => a + (b.rewardsUSD ?? 0), 0)
	const rewards = lpRewards + vault + lending
	return { lpRewards, lpFees, vault, lending, rewards, total: rewards + lpFees }
}
