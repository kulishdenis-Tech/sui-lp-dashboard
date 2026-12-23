import { useEffect, useMemo, useState } from 'react'
import { formatRawBalance, SUI_DECIMALS, USDC_DECIMALS } from './format'
import { priceRisesWithBinId, type PoolRow, type ProtocolId } from './types'

export function poolBalances(p: PoolRow): { sui: string; usdc: string } {
	const aIsSui = priceRisesWithBinId(p.coinTypeA)
	return {
		sui: formatRawBalance(aIsSui ? p.balanceA : p.balanceB, SUI_DECIMALS, 2),
		usdc: formatRawBalance(aIsSui ? p.balanceB : p.balanceA, USDC_DECIMALS, 2),
	}
}

/** Same brand icons as LP table (`PROTOCOL_BRAND_ICON_URL` / ProtocolIcon). */
export function dexMeta(protocol: ProtocolId): {
	lpProtocol: 'cetus' | 'bluefin'
	amm: 'CLMM' | 'DLMM'
	title: string
} {
	if (protocol === 'dlmm') return { lpProtocol: 'cetus', amm: 'DLMM', title: 'Cetus DLMM' }
	if (protocol === 'bluefin') return { lpProtocol: 'bluefin', amm: 'CLMM', title: 'Bluefin Spot' }
	return { lpProtocol: 'cetus', amm: 'CLMM', title: 'Cetus CLMM' }
}

/** One shared copy: survives StrictMode remounts and route changes, and is saved for the next visit. */
type MarketsCache = {
	clmm: PoolRow[]
	dlmm: PoolRow[]
	bluefin: PoolRow[]
	/** OKX / reference SUI price that came with the lists. */
	marketPrice: number | null
	atMs: number
}
let marketsCache: MarketsCache | null = null
let marketsInflight: Promise<void> | null = null

const CACHE_TTL_MS = 60_000
/** Older saved lists are not painted: TVL and APR would mislead. */
const SAVED_MAX_AGE_MS = 6 * 60 * 60_000
const SAVED_KEY = 'suilp.markets.v1'
/** The server answers at once with a list up to 15 min old and re-reads it behind; ask again for the new one. */
const SERVER_STALE_MS = 90_000
const SERVER_REREAD_MS = 9_000

function currentCache(): MarketsCache | null {
	if (marketsCache) return marketsCache
	try {
		const saved = JSON.parse(localStorage.getItem(SAVED_KEY) ?? 'null') as MarketsCache | null
		if (
			saved &&
			Date.now() - saved.atMs < SAVED_MAX_AGE_MS &&
			[saved.clmm, saved.dlmm, saved.bluefin].every(Array.isArray)
		) {
			marketsCache = saved
		}
	} catch {
		/* storage unavailable or damaged */
	}
	return marketsCache
}

function patchMarketsCache(partial: Partial<MarketsCache>): MarketsCache {
	const prev = currentCache()
	marketsCache = {
		clmm: prev?.clmm ?? [],
		dlmm: prev?.dlmm ?? [],
		bluefin: prev?.bluefin ?? [],
		marketPrice: prev?.marketPrice ?? null,
		// The age moves only when a whole round has finished, see `loadAllPools`.
		atMs: prev?.atMs ?? 0,
		...partial,
	}
	return marketsCache
}

async function fetchProtocolPools(
	protocol: ProtocolId,
): Promise<{ pools: PoolRow[]; ageMs: number; marketPrice: number | null }> {
	const r = await fetch(`/api/autopilot/market?protocol=${protocol}`)
	const j = (await r.json()) as {
		pools?: PoolRow[]
		error?: string
		ageMs?: number
		marketPriceUsdcPerSui?: number | null
	}
	if (!r.ok) throw new Error(j.error ?? `market ${protocol} failed`)
	return {
		pools: Array.isArray(j.pools) ? j.pools : [],
		ageMs: j.ageMs ?? 0,
		marketPrice: j.marketPriceUsdcPerSui != null && j.marketPriceUsdcPerSui > 0 ? j.marketPriceUsdcPerSui : null,
	}
}

const PROTOCOLS = ['clmm', 'dlmm', 'bluefin'] as const

/** One round over the three protocols; every answer is shown as it arrives. */
async function loadAllPools(onPatch: (c: MarketsCache) => void, onError: (msg: string) => void): Promise<void> {
	const errors: string[] = []
	const one = async (protocol: ProtocolId): Promise<number> => {
		try {
			const { pools, ageMs, marketPrice } = await fetchProtocolPools(protocol)
			onPatch(patchMarketsCache({ [protocol]: pools, ...(marketPrice != null ? { marketPrice } : {}) }))
			return ageMs
		} catch (e) {
			errors.push(e instanceof Error ? e.message : String(e))
			return 0
		}
	}
	const ages = await Promise.all(PROTOCOLS.map(one))
	const old = PROTOCOLS.filter((_, i) => ages[i] > SERVER_STALE_MS)
	if (old.length) {
		await new Promise((r) => setTimeout(r, SERVER_REREAD_MS))
		await Promise.all(old.map(one))
	}
	if (errors.length) {
		onError(errors.join(' · '))
		return
	}
	const done = patchMarketsCache({ atMs: Date.now() })
	try {
		localStorage.setItem(SAVED_KEY, JSON.stringify(done))
	} catch {
		/* storage full or unavailable */
	}
}

function ensureMarketsLoaded(onPatch: (c: MarketsCache) => void, onError: (msg: string) => void): Promise<void> {
	const kept = currentCache()
	if (kept) onPatch(kept)
	if (kept && Date.now() - kept.atMs < CACHE_TTL_MS) return Promise.resolve()
	if (marketsInflight) {
		return marketsInflight.then(() => {
			if (marketsCache) onPatch(marketsCache)
		})
	}
	marketsInflight = loadAllPools(onPatch, onError).finally(() => {
		marketsInflight = null
	})
	return marketsInflight
}

export function feesToTvlPct(p: PoolRow): number | null {
	const tvl = p.tvlUsd
	const fees = p.fees24hUsd
	if (tvl == null || fees == null || !Number.isFinite(tvl) || !Number.isFinite(fees) || tvl <= 0) {
		return null
	}
	return (fees / tvl) * 100
}

export function poolTickValue(p: PoolRow): number | null {
	const protocol = p.protocol
	const v = protocol === 'dlmm' ? p.binStep : p.tickSpacing
	return v == null || !Number.isFinite(v) ? null : v
}


export function useMarketPools(): {
	allPools: PoolRow[]
	marketPrice: number | null
	loading: boolean
	error: string | null
} {
	const [data, setData] = useState<MarketsCache | null>(currentCache)
	const [loading, setLoading] = useState(true)
	const [error, setError] = useState<string | null>(null)
	useEffect(() => {
		let cancelled = false
		void ensureMarketsLoaded(
			(c) => {
				if (!cancelled) setData(c)
			},
			(msg) => {
				if (!cancelled) setError(msg)
			},
		).finally(() => {
			if (!cancelled) setLoading(false)
		})
		return () => {
			cancelled = true
		}
	}, [])
	const allPools = useMemo(
		() =>
			PROTOCOLS.flatMap((protocol) => (data?.[protocol] ?? []).map((p) => ({ ...p, protocol: p.protocol ?? protocol }))).sort(
				(a, b) => (b.tvlUsd ?? 0) - (a.tvlUsd ?? 0),
			),
		[data],
	)
	return { allPools, marketPrice: data?.marketPrice ?? null, loading, error }
}
