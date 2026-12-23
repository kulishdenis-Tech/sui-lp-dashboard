/**
 * Current Earn vault deposits → Vaults tab (read-only).
 *
 * Amounts, rates and rewards are read like a Current supply (`readCurrentBook`), only for the obligations
 * in an Earn vault market. Deposits and withdrawals come from chain events: the history API has none for
 * these markets.
 */
import type { LendingSnapshot, OpenPosition } from '@/types'
import type { CurrentEarnPosition } from '@/types/currentEarn'
import {
	fetchCurrentObligations,
	fetchMarketListPage,
	readCurrentBook,
	type CurrentMarketRow,
} from '@/services/currentService'
import {
	currentEarnAppUrl,
	earnVaultOfMarket,
	loadCurrentEarnVaults,
	type CurrentEarnVault,
} from '@/services/currentEarnVaults'
import { readObligationNet, type ObligationNet } from '@/services/currentObligationFlows'
import { readLendingRewardClaims } from '@/services/currentMultiplyClaims'
import { buildClaimedRewards } from '@/services/currentMultiplyVaultsService'
import { advisorWalletCacheKey } from '@/services/server/advisorWalletCacheKey'

type VaultMarketRow = CurrentMarketRow & {
	totalSupply?: number | string
	liqAvailable?: number | string
}

const typeKey = (t: string) => t.trim().replace(/^0x/i, '').toLowerCase()
const finite = (n: unknown): number | null => {
	const v = typeof n === 'string' && n.trim() ? Number(n) : n
	return typeof v === 'number' && Number.isFinite(v) ? v : null
}

/** Interest cannot be negative; below one part in a million it is rounding of the share price. */
const ROUNDING = 1e-6

export function buildCurrentEarnPosition(input: {
	obligationId: string
	vault: CurrentEarnVault
	book: LendingSnapshot
	rewardsKnown: boolean
	marketRow: VaultMarketRow | null
	net: ObligationNet | null
	claimedRewardsUsd: number | null
	nowMs: number
}): OpenPosition | null {
	const { vault, book, marketRow, net } = input
	const supply = book.supplies.find((s) => typeKey(s.coinType) === typeKey(vault.coinType)) ?? book.supplies[0]
	if (!supply || !(supply.currentAmount > 0)) return null

	const decimals = finite(marketRow?.tokenInfo?.decimals) ?? 6
	const priceUsd = supply.currentValueUSD > 0 ? supply.currentValueUSD / supply.currentAmount : null
	// One coin and no debt in practice; anything else in the obligation still belongs to this position's value.
	const valueUsd = priceUsd != null ? book.netValueUSD : Number.NaN

	const netDeposited = net ? Number(net.netRaw) / 10 ** decimals : null
	const rawEarned = netDeposited != null ? supply.currentAmount - netDeposited : null
	const earnedAmount =
		rawEarned == null || rawEarned < -supply.currentAmount * ROUNDING ? null : Math.max(0, rawEarned)
	const earnedUsd = earnedAmount != null && priceUsd != null ? earnedAmount * priceUsd : null

	const rewards = book.rewardsToClaim ?? []
	const claimableRewardsUsd = input.rewardsKnown ? rewards.reduce((s, r) => s + r.valueUSD, 0) : null
	const base = supply.aprBreakdown?.baseAPR
	const reward = supply.aprBreakdown?.rewardAPR
	const baseAprPct = base != null && Number.isFinite(base) ? base * 100 : null
	const rewardAprPct = reward != null && Number.isFinite(reward) ? reward * 100 : null
	const openedAtMs = net?.openedAtMs ?? null
	const scaled = (raw: number | string | undefined) => {
		const n = finite(raw)
		return n != null && priceUsd != null ? (n / 10 ** decimals) * priceUsd : null
	}
	const vaultTvlUsd = scaled(marketRow?.totalSupply)
	const vaultAvailableUsd = scaled(marketRow?.liqAvailable)

	const earn: CurrentEarnPosition = {
		kind: 'current_earn',
		vaultId: vault.vaultId,
		name: vault.name,
		obligationId: input.obligationId,
		marketType: vault.marketType,
		coinType: supply.coinType,
		symbol: supply.asset,
		amount: supply.currentAmount,
		priceUsd,
		baseAprPct,
		rewardAprPct,
		rewardAprParts: (supply.aprBreakdown?.rewards ?? []).map((r) => ({ symbol: r.symbol, aprPct: r.apr * 100 })),
		netDeposited: earnedAmount != null ? netDeposited : null,
		earnedAmount,
		earnedUsd,
		claimableRewards: input.rewardsKnown
			? rewards.map((r) => ({
					symbol: r.symbol,
					coinType: r.coinType,
					amountRaw: '',
					decimals: null,
					amount: r.amount,
					amountUsd: r.valueUSD,
				}))
			: null,
		claimableRewardsUsd,
		claimedRewardsUsd: input.claimedRewardsUsd,
		openedAtMs,
		vaultTvlUsd,
		vaultAvailableUsd,
		withdrawalDays: vault.withdrawalDays,
		appUrl: currentEarnAppUrl(vault.vaultId),
	}

	const costKnown = earnedAmount != null && netDeposited != null && netDeposited > 0 && priceUsd != null
	const depositedUSD = costKnown ? netDeposited * priceUsd : 0
	const pnlUSD = costKnown ? (earnedUsd ?? 0) + (input.claimedRewardsUsd ?? 0) + (claimableRewardsUsd ?? 0) : 0

	return {
		id: input.obligationId,
		// Same shelf as the other Earn vaults: `cetusVault` marks it as a vault, `currentEarn` says which.
		protocol: 'cetus',
		poolId: input.obligationId,
		pair: vault.name,
		tokenA: supply.asset,
		tokenB: supply.asset,
		tokenAAddress: supply.coinType,
		tokenBAddress: supply.coinType,
		tokenAIconUrl: supply.iconUrl ?? undefined,
		tokenBIconUrl: supply.iconUrl ?? undefined,
		tokenADecimals: decimals,
		tokenBDecimals: decimals,
		fee: 0,
		tickLower: 0,
		tickUpper: 0,
		currentTick: 0,
		currentSqrtPrice: '0',
		liquidity: supply.receiptRaw && supply.receiptRaw !== '0' ? supply.receiptRaw : '1',
		lifecycleStatus: 'active',
		// No price range: keep it out of every "in range" count, like Multiply.
		status: 'out_of_range',
		tokenAAmount: supply.currentAmount,
		tokenBAmount: 0,
		currentPriceA_USD: priceUsd ?? Number.NaN,
		currentPriceB_USD: priceUsd ?? Number.NaN,
		currentValueUSD: valueUsd,
		depositedUSD,
		pnlUSD,
		pnlPct: costKnown ? (pnlUSD / depositedUSD) * 100 : 0,
		unclaimedFeeA: 0,
		unclaimedFeeB: 0,
		unclaimedFeeUSD: 0,
		unclaimedRewardUSD: claimableRewardsUsd ?? Number.NaN,
		openedAt: openedAtMs != null ? openedAtMs / 1000 : 0,
		daysOpen: openedAtMs != null ? Math.max(0, (input.nowMs - openedAtMs) / 86_400_000) : Number.NaN,
		lifetimeEarningsUSD: input.claimedRewardsUsd ?? Number.NaN,
		// One coin: whatever it earned is exactly what holding the coin would not have.
		vsHodlDeltaUSD: pnlUSD,
		aprEstimatePct: baseAprPct != null ? baseAprPct + (rewardAprPct ?? 0) : Number.NaN,
		currentEarn: earn,
		cetusVault: {
			vaultId: vault.vaultId,
			lpTokenType: 'current-earn',
			lpTokenRaw: supply.receiptRaw ?? '0',
			lpTokenAmount: 0,
			feeLabel: 'Vault',
			provider: 'Current',
			quoteCoinType: supply.coinType,
			vaultTvlUsd: vaultTvlUsd != null && vaultTvlUsd > 0 ? vaultTvlUsd : undefined,
			sharePct: vaultTvlUsd != null && vaultTvlUsd > 0 && Number.isFinite(valueUsd) ? (valueUsd / vaultTvlUsd) * 100 : undefined,
			vaultAprPct: baseAprPct ?? undefined,
			rewardAprPct: rewardAprPct ?? undefined,
			pendingStakeRewards: rewards.length
				? rewards.map((r) => ({ symbol: r.symbol, coinType: r.coinType, amount: r.amount, amountUSD: r.valueUSD }))
				: undefined,
		},
	}
}

async function claimedUsd(wallet: string, obligationId: string, rows: CurrentMarketRow[]): Promise<number | null> {
	const events = await readLendingRewardClaims(wallet, [obligationId]).catch(() => null)
	if (events == null) return null
	return (await buildClaimedRewards({ events, totals: [] }, 'complete', rows)).usd
}

async function load(wallet: string): Promise<OpenPosition[]> {
	const [obligations, vaults] = await Promise.all([fetchCurrentObligations(wallet), loadCurrentEarnVaults()])
	const mine = obligations.flatMap((ob) => {
		const vault = earnVaultOfMarket(vaults, ob.marketType)
		return vault ? [{ ob, vault }] : []
	})
	const out = await Promise.all(
		mine.map(async ({ ob, vault }) => {
			const marketRows = (await fetchMarketListPage(vault.marketName).catch((e) => {
				console.warn('[current-earn] market row unavailable', vault.marketName, e instanceof Error ? e.message : e)
				return [] as CurrentMarketRow[]
			})) as VaultMarketRow[]
			const own = marketRows.filter((r) => typeKey(r.marketType ?? '') === typeKey(vault.marketType))
			const obligationId = ob.obligationObject!
			const { book, rewardsKnown } = await readCurrentBook(wallet, [ob], { skipCashflow: true, extraMarketRows: own })
			const supply = book.supplies.find((s) => typeKey(s.coinType) === typeKey(vault.coinType)) ?? book.supplies[0]
			if (!supply) return null
			const [net, claimedRewardsUsd] = await Promise.all([
				readObligationNet(wallet, obligationId, supply.coinType, BigInt(supply.receiptRaw ?? '0')).catch((e) => {
					console.warn('[current-earn] deposit history unavailable', e instanceof Error ? e.message : e)
					return null
				}),
				claimedUsd(wallet, obligationId, own),
			])
			return buildCurrentEarnPosition({
				obligationId,
				vault,
				book,
				rewardsKnown,
				marketRow: own.find((r) => typeKey(r.token ?? '') === typeKey(supply.coinType)) ?? null,
				net,
				claimedRewardsUsd,
				nowMs: Date.now(),
			})
		}),
	)
	return out.filter((p): p is OpenPosition => p != null)
}

/** A failed refresh keeps the last rows for a while, so one API hiccup does not drop the deposit from totals. */
const STALE_MAX_MS = 15 * 60_000
const last = new Map<string, { rows: OpenPosition[]; atMs: number }>()
const inflight = new Map<string, Promise<OpenPosition[]>>()

export function clearCurrentEarnPositionCache(): void {
	last.clear()
	inflight.clear()
}

export function getCurrentEarnVaultPositions(walletAddress: string): Promise<OpenPosition[]> {
	const key = advisorWalletCacheKey(walletAddress)
	const running = inflight.get(key)
	if (running) return running
	const work = load(walletAddress)
		.then((rows) => {
			last.set(key, { rows, atMs: Date.now() })
			return rows
		})
		.catch((e) => {
			const prev = last.get(key)
			if (prev?.rows.length && Date.now() - prev.atMs < STALE_MAX_MS) {
				console.warn('[current-earn] refresh failed, keeping the last rows', e)
				return prev.rows.map((p) => ({ ...p, readStale: true, lastSuccessAtMs: prev.atMs }))
			}
			throw e
		})
		.finally(() => {
			inflight.delete(key)
		})
	inflight.set(key, work)
	return work
}
