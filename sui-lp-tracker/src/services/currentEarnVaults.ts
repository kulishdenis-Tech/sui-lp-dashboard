/**
 * Which Current markets are Earn vaults. An Earn deposit is an ordinary lending obligation, but in a
 * market of its own, so the market type is what tells a vault deposit from a supply on Lend.
 *
 * Source: GET https://api.current.finance/vault/getVaultList
 */
import { extFetchUrl } from '@/utils/externalFetchUrl'

const API = 'https://api.current.finance'
const MARKET_PKG = 'fe1d8929d13b00aaecd7642dec1c6d41cab82882a1b139efa46bf61dfd6380bf'

export type CurrentEarnVault = {
	vaultId: string
	name: string
	marketType: string
	/** Short name for `/market/getMarketList?marketType=`. */
	marketName: string
	coinType: string
	withdrawalDays: number | null
}

/**
 * Known vaults, so a deposit is recognized also when the list cannot be read or no longer carries the
 * vault: the lending book and the vault reader must agree, or the money is counted twice or not at all.
 */
const KNOWN: CurrentEarnVault[] = [
	{
		vaultId: 'usdc-commodity-yield',
		name: 'Current USDC Vault',
		marketType: `${MARKET_PKG}::market_type::Market02`,
		marketName: 'Market02',
		coinType: 'dba34672e30cb065b1f93e3ab55318768fd6fef66c15942c9f7cb846e2f900e7::usdc::USDC',
		withdrawalDays: 3,
	},
]

const TTL_MS = 30 * 60_000
const RETRY_MS = 60_000

let cache: { rows: CurrentEarnVault[]; until: number } | null = null
let inflight: Promise<CurrentEarnVault[]> | null = null

export function clearCurrentEarnVaultCache(): void {
	cache = null
	inflight = null
}

function typeKey(t: string): string {
	return t.trim().replace(/^0x/i, '').toLowerCase()
}

type ApiVault = {
	vaultId?: string
	name?: string
	marketType?: string
	marketName?: string
	coinType?: string
	withdrawalDurationDays?: number | string | null
}

/** Listed vaults plus the known ones the list does not carry. */
export function mergeCurrentEarnVaults(listed: readonly ApiVault[]): CurrentEarnVault[] {
	const out: CurrentEarnVault[] = []
	const seen = new Set<string>()
	for (const v of listed) {
		if (!v.vaultId || !v.marketType || !v.coinType) continue
		// Never take the shared lending markets for a vault, whatever the list says.
		const marketName = v.marketName || (v.marketType.split('::').pop() ?? '')
		if (marketName === 'MainMarket') continue
		const key = typeKey(v.marketType)
		if (seen.has(key)) continue
		seen.add(key)
		const days = Number(v.withdrawalDurationDays)
		out.push({
			vaultId: v.vaultId,
			name: v.name?.trim() || 'Current Vault',
			marketType: v.marketType,
			marketName,
			coinType: v.coinType,
			withdrawalDays: v.withdrawalDurationDays != null && Number.isFinite(days) ? days : null,
		})
	}
	for (const k of KNOWN) if (!seen.has(typeKey(k.marketType))) out.push(k)
	return out
}

/** Never throws: without the list, the last answer or the known vaults. */
export function loadCurrentEarnVaults(): Promise<CurrentEarnVault[]> {
	if (cache && Date.now() < cache.until) return Promise.resolve(cache.rows)
	inflight ??= (async () => {
		try {
			const res = await fetch(extFetchUrl(`${API}/vault/getVaultList`), { signal: AbortSignal.timeout(10_000) })
			if (!res.ok) throw new Error(`HTTP ${res.status}`)
			const json = (await res.json()) as { code?: number; data?: ApiVault[] }
			if ((json.code != null && json.code !== 0) || !Array.isArray(json.data)) throw new Error('bad answer')
			cache = { rows: mergeCurrentEarnVaults(json.data), until: Date.now() + TTL_MS }
		} catch (e) {
			console.warn('[current-earn] vault list unavailable', e instanceof Error ? e.message : e)
			cache = { rows: cache?.rows ?? mergeCurrentEarnVaults([]), until: Date.now() + RETRY_MS }
		}
		return cache.rows
	})().finally(() => {
		inflight = null
	})
	return inflight
}

export function earnVaultOfMarket(
	vaults: readonly CurrentEarnVault[],
	marketType: string | null | undefined,
): CurrentEarnVault | null {
	if (!marketType) return null
	const key = typeKey(marketType)
	return vaults.find((v) => typeKey(v.marketType) === key) ?? null
}

export function currentEarnAppUrl(vaultId: string): string {
	return `https://app.current.finance/earn/${encodeURIComponent(vaultId)}?tab=my-position`
}
