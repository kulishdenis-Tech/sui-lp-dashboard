import { normalizeSuiAddress } from '@mysten/sui/utils'
import { getWalletBalance } from '@/services/balanceService'
import { getLendingPositions } from '@/services/lendingService'
import { getNaviPositions, EMPTY_NAVI_SNAP } from '@/services/naviService'
import { getCurrentPositions, EMPTY_CURRENT_SNAP } from '@/services/currentService'
import { getSuilendPositions, EMPTY_SUILEND_SNAP } from '@/services/suilendService'
import { getScallopPositions, EMPTY_SCALLOP_SNAP } from '@/services/scallopLendingService'
import { classifyAllBalances, sumVisibleWalletUSD } from '@/services/tokenClassifier'
import { liquidityUsdOrNull, positionValueUsdOrNull } from '@/utils/positionDerivedMetrics'
import { isCurrentMultiplyVaultPosition, multiplyPortfolioContribution } from '@/utils/currentMultiplyVault'
import { finiteUsd } from '@/utils/finiteUsd'
import {
	currentHourBucket,
	makeSnapshotId,
	type PortfolioSnapshot,
} from '@/services/portfolioSnapshotIdb'
import { createServerSuiClient } from '@/services/serverSuiClient'
import { loadAllPortfolioLpSources, type PortfolioLpSourceLoad, type PortfolioLpSourceStatus } from '@/services/portfolioLpSources'
import type { LendingSnapshot } from '@/types'

const EMPTY_LEND: LendingSnapshot = {
	supplies: [],
	borrows: [],
	totalSuppliedUSD: 0,
	totalBorrowedUSD: 0,
	netValueUSD: 0,
	healthFactor: null,
	rewardsToClaim: [],
	protocol: 'AlphaLend',
}

export type LendingSourceStatus = {
	id: 'alphalend' | 'navi' | 'current' | 'suilend' | 'scallop'
	ok: boolean
	error?: string
	/** Soft-empty / unavailable borrows — not treated as confirmed zero debt. */
	status: 'ok' | 'unavailable' | 'error'
}

export type PortfolioSnapshotResult = {
	snapshot: PortfolioSnapshot | null
	incomplete: boolean
	lpSources: PortfolioLpSourceStatus[]
	lendingSources: LendingSourceStatus[]
	/** Previous complete snapshot should be kept by caller when incomplete && prior exists. */
	preservePreviousIfIncomplete: boolean
	/** Live open positions from the same load (Home overview / risk bands). */
	positions: import('@/types').OpenPosition[]
	/** Current lending book from the same load (HF / liq price). */
	current: LendingSnapshot
	/** Raw books from the same load — used to persist the full portfolio state for instant open. */
	raw?: {
		tokenBalances: Awaited<ReturnType<typeof getWalletBalance>>
		lending: LendingSnapshot
		navi: LendingSnapshot
		current: LendingSnapshot
		suilend: LendingSnapshot
		scallop: LendingSnapshot
		walletVisibleUSD: number
	}
}

function logSnapErr(part: string, e: unknown) {
	const msg = e instanceof Error ? e.message : String(e)
	console.error(`[snapshot] ${part}:`, msg)
}

/**
 * Load portfolio components and build a 15-min bucket snapshot (no LP event enrichment).
 * Used by cron / GitHub Actions — mirrors client `loadAll` LP source registry (incl. DLMM).
 *
 * Per-source `{ ok, error? }`: fetch error ≠ confirmed zero.
 * `incomplete` when any LP source failed — callers must not overwrite a complete snapshot.
 */
export async function loadPortfolioSnapshotForAddress(
	rawAddress: string,
): Promise<PortfolioSnapshot | null> {
	const full = await loadPortfolioSnapshotDetailed(rawAddress)
	// Incomplete loads are not returned. Callers must not upsert a partial over a complete bucket.
	if (full.incomplete || !full.snapshot) return null
	return { ...full.snapshot, incomplete: false, lpSources: full.lpSources }
}

export async function loadPortfolioSnapshotDetailed(
	rawAddress: string,
): Promise<PortfolioSnapshotResult> {
	return loadPortfolioSnapshotDetailedOnce(rawAddress)
}

async function loadPortfolioSnapshotDetailedOnce(
	rawAddress: string,
): Promise<PortfolioSnapshotResult> {
	const walletAddr = normalizeSuiAddress(rawAddress).toLowerCase()
	const client = createServerSuiClient()
	const lendingSources: LendingSourceStatus[] = []

	let balanceOk = true
	const balance = await getWalletBalance(walletAddr, client).catch((e) => {
		balanceOk = false
		logSnapErr('balance', e)
		return [] as Awaited<ReturnType<typeof getWalletBalance>>
	})

	let lend = EMPTY_LEND
	try {
		lend = await getLendingPositions(walletAddr)
		lendingSources.push({ id: 'alphalend', ok: true, status: 'ok' })
	} catch (e) {
		logSnapErr('alphalend', e)
		lendingSources.push({
			id: 'alphalend',
			ok: false,
			error: e instanceof Error ? e.message : String(e),
			status: 'error',
		})
	}

	let navi = EMPTY_NAVI_SNAP
	try {
		navi = await getNaviPositions(walletAddr)
		lendingSources.push({ id: 'navi', ok: true, status: 'ok' })
	} catch (e) {
		logSnapErr('navi', e)
		lendingSources.push({
			id: 'navi',
			ok: false,
			error: e instanceof Error ? e.message : String(e),
			status: 'error',
		})
	}

	let current = EMPTY_CURRENT_SNAP
	try {
		current = await getCurrentPositions(walletAddr)
		lendingSources.push({ id: 'current', ok: true, status: 'ok' })
	} catch (e) {
		logSnapErr('current', e)
		lendingSources.push({
			id: 'current',
			ok: false,
			error: e instanceof Error ? e.message : String(e),
			status: 'error',
		})
	}

	let suilend = EMPTY_SUILEND_SNAP
	try {
		suilend = await getSuilendPositions(walletAddr)
		if (suilend.incomplete || suilend.error) {
			lendingSources.push({
				id: 'suilend',
				ok: false,
				error: suilend.error ?? 'incomplete',
				status: 'error',
			})
		} else {
			lendingSources.push({ id: 'suilend', ok: true, status: 'ok' })
		}
	} catch (e) {
		logSnapErr('suilend', e)
		lendingSources.push({
			id: 'suilend',
			ok: false,
			error: e instanceof Error ? e.message : String(e),
			status: 'error',
		})
	}

	let scallop = EMPTY_SCALLOP_SNAP
	try {
		scallop = await getScallopPositions(walletAddr)
		if (scallop.incomplete || scallop.error) {
			lendingSources.push({
				id: 'scallop',
				ok: false,
				error: scallop.error ?? 'incomplete',
				status: 'error',
			})
		} else {
			lendingSources.push({ id: 'scallop', ok: true, status: 'ok' })
		}
	} catch (e) {
		logSnapErr('scallop', e)
		lendingSources.push({
			id: 'scallop',
			ok: false,
			error: e instanceof Error ? e.message : String(e),
			status: 'error',
		})
	}

	const lp = await loadAllPortfolioLpSources(walletAddr)

	let walletVisibleUSD = 0
	let classifyOk = true
	try {
		const bucket = await classifyAllBalances(balance)
		walletVisibleUSD = sumVisibleWalletUSD(bucket)
	} catch (e) {
		classifyOk = false
		logSnapErr('walletClassify', e)
	}

	const assembled = assemblePortfolioSnapshot({
		walletAddr,
		hourBucket: currentHourBucket(),
		balanceOk,
		classifyOk,
		walletUSD: finiteUsd(walletVisibleUSD),
		lpLoads: lp.loads,
		positions: lp.positions,
		lendingSources,
		lendingNetUSD: finiteUsd(
			finiteUsd(lend.netValueUSD) +
				finiteUsd(navi.netValueUSD) +
				finiteUsd(current.netValueUSD) +
				finiteUsd(suilend.netValueUSD) +
				finiteUsd(scallop.netValueUSD),
		),
		current,
	})
	return {
		...assembled,
		raw: {
			tokenBalances: balance,
			lending: lend,
			navi,
			current,
			suilend,
			scallop,
			walletVisibleUSD: finiteUsd(walletVisibleUSD),
		},
	}
}

export function assemblePortfolioSnapshot(input: {
	walletAddr: string
	hourBucket: number
	balanceOk: boolean
	classifyOk: boolean
	walletUSD: number
	lpLoads: PortfolioLpSourceLoad[]
	positions: import('@/types').OpenPosition[]
	lendingSources: LendingSourceStatus[]
	lendingNetUSD: number
	current?: LendingSnapshot
}): PortfolioSnapshotResult {
	const lpSources: PortfolioLpSourceStatus[] = input.lpLoads.map((l) => ({
		id: l.id,
		ok: l.ok,
		error: l.error,
		count: l.ok ? l.positions.length : 0,
	}))
	const lpIncomplete = input.lpLoads.some((l) => !l.ok || l.incomplete === true)
	const lendingIncomplete = input.lendingSources.some((s) => s.status !== 'ok' || !s.ok)
	const incomplete = lpIncomplete || lendingIncomplete || !input.balanceOk || !input.classifyOk

	// Match computeNetWorth: Multiply equity; else Value; else known Liquidity (incomplete unclaimed ≠ $0 LP).
	let lpUSD = 0
	let aftermathUSD = 0
	for (const p of input.positions) {
		if (p.protocol === 'unsupported' || p.protocol === 'staking' || p.status === 'unsupported') continue
		const val = isCurrentMultiplyVaultPosition(p)
			? multiplyPortfolioContribution(p).usd
			: (positionValueUsdOrNull(p) ?? liquidityUsdOrNull(p))
		if (val == null) continue
		if (p.protocol === 'aftermath') aftermathUSD += val
		else lpUSD += val
	}

	const walletUSD = finiteUsd(input.walletUSD)
	const totalUSD = finiteUsd(walletUSD + lpUSD + aftermathUSD + input.lendingNetUSD)
	const current = input.current ?? EMPTY_CURRENT_SNAP
	if (totalUSD <= 0 && !incomplete) {
		return {
			snapshot: null,
			incomplete: false,
			lpSources,
			lendingSources: input.lendingSources,
			preservePreviousIfIncomplete: false,
			positions: input.positions,
			current,
		}
	}

	const snapshot: PortfolioSnapshot = {
		id: makeSnapshotId(input.walletAddr, input.hourBucket),
		walletAddr: input.walletAddr,
		hourBucket: input.hourBucket,
		ts: input.hourBucket,
		lpUSD: finiteUsd(lpUSD),
		aftermathUSD: finiteUsd(aftermathUSD),
		lendingNetUSD: input.lendingNetUSD,
		walletUSD,
		totalUSD,
		incomplete,
		lpSources,
		observedAtMs: Date.now(),
	}

	return {
		snapshot,
		incomplete,
		lpSources,
		lendingSources: input.lendingSources,
		preservePreviousIfIncomplete: incomplete,
		positions: input.positions,
		current,
	}
}
