import { describe, expect, it } from 'vitest'
import { buildCurrentEarnPosition } from '@/services/currentEarnVaultsService'
import { mergeCurrentEarnVaults } from '@/services/currentEarnVaults'
import { buildEarningsSample } from '@/services/server/earningsLog'
import { vaultEarned } from '@/services/server/earningsReport'
import { aggregateOpenMetrics } from '@/utils/aggregateOpenMetrics'
import { claimableNow } from '@/utils/claimable'
import { vaultAprPct } from '@/utils/currentEarnVault'
import { isLpPositionHistoryEnriched, positionUsesOnChainLpHistory } from '@/utils/lpPositionHistoryUi'
import { inferPortfolioLpSourceId } from '@/utils/portfolioPositionKeys'
import { positionValueUsd } from '@/utils/positionDerivedMetrics'
import { allocationKey, classifyLpBand, computeTokenExposure } from '@/pages/overviewLab/overviewMetrics'
import type { LendingSnapshot, SupplyPosition } from '@/types'

const vault = mergeCurrentEarnVaults([])[0]!
const NOW = 1798047043478 + 86_400_000

function book(amount: number, reward = 0.5): LendingSnapshot {
	const supply = {
		id: 's',
		asset: 'USDC',
		coinType: `0x${vault.coinType}`,
		currentAmount: amount,
		currentValueUSD: amount * 0.9998,
		receiptRaw: '9979249966',
		aprBreakdown: { baseAPR: 0.0828, rewardAPR: 0.0568, rewards: [{ symbol: 'USDC', apr: 0.0568 }], rewardReadStatus: 'complete' },
	} as unknown as SupplyPosition
	return {
		supplies: [supply],
		borrows: [],
		totalSuppliedUSD: supply.currentValueUSD,
		totalBorrowedUSD: 0,
		netValueUSD: supply.currentValueUSD,
		healthFactor: null,
		netAPR: null,
		dailyEarningsUSD: null,
		rewardsToClaim: reward > 0 ? [{ coinType: `0x${vault.coinType}`, symbol: 'USDC', amount: reward, valueUSD: reward }] : [],
		cashflowUsd: null,
		protocol: 'Current',
	} as LendingSnapshot
}

const build = (amount: number, over: Partial<Parameters<typeof buildCurrentEarnPosition>[0]> = {}) =>
	buildCurrentEarnPosition({
		obligationId: '0xa5b932',
		vault,
		book: book(amount),
		rewardsKnown: true,
		marketRow: { totalSupply: 4226155093292, liqAvailable: 505968593499, tokenInfo: { decimals: 6 } },
		net: { netRaw: 10_000_000_000n, openedAtMs: 1798047043478 },
		claimedRewardsUsd: 0,
		nowMs: NOW,
		...over,
	})!

describe('Current Earn vault position', () => {
	it('shows the deposit, what it earned and what can be claimed', () => {
		const p = build(10_002.27)
		expect(p.pair).toBe('Current USDC Vault')
		expect(p.currentEarn).toMatchObject({ netDeposited: 10_000, vaultId: 'usdc-commodity-yield', withdrawalDays: 3 })
		expect(p.currentEarn!.earnedAmount).toBeCloseTo(2.27, 6)
		expect(p.currentEarn!.vaultAvailableUsd).toBeCloseTo(505_968.59 * 0.9998, 0)
		expect(positionValueUsd(p)).toBeCloseTo(10_002.27 * 0.9998 + 0.5, 6)
		expect(p.pnlUSD).toBeCloseTo(2.27 * 0.9998 + 0.5, 6)
		expect(vaultAprPct(p)).toBeCloseTo(13.96, 6)
		expect(p.daysOpen).toBeCloseTo(1, 6)
		expect(isLpPositionHistoryEnriched(p, {})).toBe(true)
	})

	it('without a verified history nothing is called earned', () => {
		const p = build(10_002.27, { net: null })
		expect(p.currentEarn).toMatchObject({ netDeposited: null, earnedAmount: null, earnedUsd: null })
		expect(p.pnlUSD).toBe(0)
		expect(p.depositedUSD).toBe(0)
		expect(isLpPositionHistoryEnriched(p, {})).toBe(false)
		// Interest is never negative: such an answer means a wrong share price, not a loss.
		expect(build(9_979).currentEarn!.earnedAmount).toBeNull()
	})

	it('unread rewards stay unknown and do not hide the deposit', () => {
		const p = build(10_000, { rewardsKnown: false })
		expect(p.currentEarn!.claimableRewardsUsd).toBeNull()
		expect(Number.isNaN(p.unclaimedRewardUSD)).toBe(true)
		expect(p.currentValueUSD).toBeCloseTo(9_998, 6)
	})

	it('an emptied vault is not a position', () => {
		expect(buildCurrentEarnPosition({ ...{ obligationId: '0x1', vault, rewardsKnown: true, marketRow: null, net: null, claimedRewardsUsd: null, nowMs: NOW }, book: { ...book(1), supplies: [] } })).toBeNull()
	})

	it('is a vault everywhere: allocation, claimable, exposure, never an LP range', () => {
		const p = build(10_000)
		expect(allocationKey(p)).toBe('current-vault')
		expect(inferPortfolioLpSourceId(p)).toBe('current-earn')
		expect(classifyLpBand(p)).toBe('unknown')
		expect(positionUsesOnChainLpHistory(p)).toBe(false)
		expect(claimableNow(0, [p], [])).toEqual({ lp: 0, vault: 0.5, lending: 0, total: 0.5 })
		const x = computeTokenExposure({ walletBalances: [], openPositions: [p], lendingSnaps: [] } as never)
		expect(x.assets).toHaveLength(1)
		expect(x.assets[0]!.usd).toBeCloseTo(9_998, 6)
		expect(aggregateOpenMetrics([p]).totalValueUsd).toBeCloseTo(9_998.5, 6)
	})

	it('daily earnings count interest and rewards, not the deposit', () => {
		const totals = { net: 0, walletUSD: 0, lpUSD: 0, lendingNetUSD: 0 }
		const s = (amount: number, reward: number, t: number, over = {}) =>
			buildEarningsSample(totals, [build(amount, { book: book(amount, reward), ...over })], t)
		const a = s(10_000.1, 0.1, 1)
		const b = s(10_001.1, 0.4, 2)
		expect(b.vaults![0]!.label).toBe('Current USDC Vault')
		expect(vaultEarned(a, b)).toBeCloseTo(1 * 0.9998 + 0.3, 6)
		// First sight of the vault: no baseline, no income.
		expect(vaultEarned(buildEarningsSample(totals, [], 0), a)).toBeNull()
		// A top-up moves the deposit, not the income.
		const c = s(15_001.2, 0.4, 3, { net: { netRaw: 15_000_000_000n, openedAtMs: 1 } })
		expect(vaultEarned(b, c)).toBeCloseTo(0.1 * 0.9998, 6)
		// Emptied and opened again: interest restarts from zero, which is not a loss.
		const d = s(5_000, 0.4, 4, { net: { netRaw: 5_000_000_000n, openedAtMs: 4 } })
		expect(vaultEarned(c, d)).toBeCloseTo(0, 6)
	})
})
