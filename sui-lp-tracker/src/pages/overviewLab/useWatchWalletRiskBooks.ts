import { useEffect, useMemo, useState } from 'react'
import { useWalletNicknames } from '@/config/walletNicknameStore'
import { getClientWatchWallets } from '@/config/watchWallets'
import { fetchSharedServerState, serverStateIsFresh } from '@/store/portfolioStateCache'
import { useAppStore } from '@/store/appStore'
import type { LendingSnapshot, OpenPosition } from '@/types'
import { isCurrentMultiplyVaultPosition } from '@/utils/currentMultiplyVault'
import { shortAddress } from '@/utils/formatting'
import type { OverviewWalletBook } from '@/pages/overviewLab/overviewRisk'

function normalize(addr: string | null | undefined): string {
	return (addr ?? '').trim().toLowerCase()
}

interface CachedWatchRisk {
	extra: Record<string, LendingSnapshot | null>
	extraMultiply: OpenPosition[]
	extraMultiplyOwner: Record<string, string>
}

/** Last successful watch-wallet books. Overview unmounts on tab change, so the next visit would otherwise paint an empty Risk table until the refetch lands. */
const watchRiskCache = new Map<string, CachedWatchRisk>()

/** The other wallet's Current book: the server already has it; the chain read is the fallback. */
async function readWatchWallet(addr: string): Promise<{ addr: string; snap: LendingSnapshot | null; multiply: OpenPosition[] }> {
	const state = await fetchSharedServerState(addr).catch(() => null)
	if (state && serverStateIsFresh(state)) {
		return { addr, snap: state.currentSnapshot, multiply: state.openPositions.filter(isCurrentMultiplyVaultPosition) }
	}
	const [current, vaults] = await Promise.all([
		import('@/services/currentService'),
		import('@/services/currentMultiplyVaultsService'),
	])
	const [snap, multiply] = await Promise.all([
		current.getCurrentPositions(addr).catch((error: unknown) => {
			console.warn('[overview-risk] Current read failed for a watch wallet', error)
			return null
		}),
		vaults.getCurrentMultiplyVaultPositions(addr).catch((error: unknown) => {
			console.warn('[overview-risk] Multiplier read failed for a watch wallet', error)
			return [] as OpenPosition[]
		}),
	])
	return { addr, snap, multiply }
}

export interface WatchWalletRisk {
	books: OverviewWalletBook[]
	/** Multiply vaults on watch wallets other than the open address. */
	extraMultiply: OpenPosition[]
	/** Position id → owning wallet, so a nickname can sit on the multiplier row. */
	multiplyOwner: Record<string, string>
}

/**
 * Current books for every watch wallet, plus the address open in `?wallet=`
 * when it is not already on the list. The open snapshot and its positions are
 * reused; the others are read on their own.
 */
export function useWatchWalletRiskBooks(
	activeAddress: string | null,
	activeSnapshot: LendingSnapshot | null,
	isLoadingLending: boolean,
	openPositions: readonly OpenPosition[],
): WatchWalletRisk {
	const active = normalize(activeAddress)
	const addressKey = useMemo(() => {
		const set = new Set(getClientWatchWallets())
		if (active) set.add(active)
		return [...set].sort().join('|')
	}, [active])
	const addresses = useMemo(() => (addressKey ? addressKey.split('|') : []), [addressKey])
	const seeded = watchRiskCache.get(addressKey)
	const [seenKey, setSeenKey] = useState(addressKey)
	const [extra, setExtra] = useState<Record<string, LendingSnapshot | null>>(seeded?.extra ?? {})
	const [extraMultiply, setExtraMultiply] = useState<OpenPosition[]>(seeded?.extraMultiply ?? [])
	const [extraMultiplyOwner, setExtraMultiplyOwner] = useState<Record<string, string>>(
		seeded?.extraMultiplyOwner ?? {},
	)
	if (seenKey !== addressKey) {
		const hit = watchRiskCache.get(addressKey)
		setSeenKey(addressKey)
		setExtra(hit?.extra ?? {})
		setExtraMultiply(hit?.extraMultiply ?? [])
		setExtraMultiplyOwner(hit?.extraMultiplyOwner ?? {})
	}
	const { wallets: nicknameWallets } = useWalletNicknames()
	/** Moves every 5 min while the page is refreshed: the other wallet's risk must not freeze at first load. */
	const refreshTick = useAppStore((s) => Math.floor((s.lendingLastUpdated ?? 0) / 300_000))

	useEffect(() => {
		if (isLoadingLending) return
		const others = addresses.filter((addr) => addr !== active)
		if (others.length === 0) {
			watchRiskCache.delete(addressKey)
			setExtra({})
			setExtraMultiply([])
			setExtraMultiplyOwner({})
			return
		}
		let cancelled = false
		void Promise.all(others.map(readWatchWallet)).then((rows) => {
			if (cancelled) return
			const prev = watchRiskCache.get(addressKey)
			const next: Record<string, LendingSnapshot | null> = {}
			const multiply: OpenPosition[] = []
			const owners: Record<string, string> = {}
			for (const row of rows) {
				next[row.addr] = row.snap ?? prev?.extra[row.addr] ?? null
				for (const position of row.multiply) {
					multiply.push(position)
					owners[position.id] = row.addr
				}
			}
			watchRiskCache.set(addressKey, {
				extra: next,
				extraMultiply: multiply,
				extraMultiplyOwner: owners,
			})
			setExtra(next)
			setExtraMultiply(multiply)
			setExtraMultiplyOwner(owners)
		})
		return () => {
			cancelled = true
		}
	}, [active, addresses, addressKey, isLoadingLending, refreshTick])

	const books = useMemo(() => {
		const nameOf = (addr: string) =>
			nicknameWallets.find((row) => row.address === addr)?.nickname ?? shortAddress(addr)
		return addresses.map((addr) => ({
			walletId: addr,
			label: nameOf(addr),
			current: addr === active ? activeSnapshot : (extra[addr] ?? null),
		}))
	}, [addresses, active, activeSnapshot, extra, nicknameWallets])
	const multiplyOwner = useMemo(() => {
		const map: Record<string, string> = { ...extraMultiplyOwner }
		if (active) {
			for (const position of openPositions) {
				if (isCurrentMultiplyVaultPosition(position)) map[position.id] = active
			}
		}
		return map
	}, [active, extraMultiplyOwner, openPositions])
	return { books, extraMultiply, multiplyOwner }
}
