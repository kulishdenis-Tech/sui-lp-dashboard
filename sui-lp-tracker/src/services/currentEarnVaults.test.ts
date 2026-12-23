import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { clearCurrentEarnVaultCache, earnVaultOfMarket, loadCurrentEarnVaults, mergeCurrentEarnVaults } from '@/services/currentEarnVaults'
import { getCurrentClaimGroups, getCurrentPositions } from '@/services/currentService'
import { EMPTY_CURRENT_SNAP } from '@/services/lendingEmptySnaps'

const M = 'fe1d8929d13b00aaecd7642dec1c6d41cab82882a1b139efa46bf61dfd6380bf::market_type::'
const WALLET = `0x${'9'.repeat(64)}`

const answer = (data: unknown) => new Response(JSON.stringify({ code: 0, data }), { status: 200 })

describe('Current Earn vault list', () => {
	beforeEach(() => clearCurrentEarnVaultCache())
	afterEach(() => vi.unstubAllGlobals())

	it('takes listed vaults, keeps the known one, never the main lending market', () => {
		const rows = mergeCurrentEarnVaults([
			{ vaultId: 'x', name: 'New vault', marketType: `${M}Market03`, marketName: 'Market03', coinType: '2::sui::SUI', withdrawalDurationDays: 1 },
			{ vaultId: 'bad', name: 'Main', marketType: `${M}MainMarket`, marketName: 'MainMarket', coinType: '2::sui::SUI' },
		])
		expect(rows.map((r) => r.vaultId)).toEqual(['x', 'usdc-commodity-yield'])
		expect(earnVaultOfMarket(rows, `0x${M}Market02`)?.name).toBe('Current USDC Vault')
		expect(earnVaultOfMarket(rows, `${M}MainMarket`)).toBeNull()
	})

	it('knows the USDC vault when the list cannot be read', async () => {
		vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')))
		expect(earnVaultOfMarket(await loadCurrentEarnVaults(), `${M}Market02`)?.vaultId).toBe('usdc-commodity-yield')
	})

	it('a vault deposit is not part of the lending book or its claim', async () => {
		vi.stubGlobal(
			'fetch',
			vi.fn(async (url: string) =>
				String(url).includes('getObligationList')
					? answer([{ obligationObject: '0xa5b932', marketType: `${M}Market02` }])
					: answer([]),
			),
		)
		expect(await getCurrentPositions(WALLET)).toBe(EMPTY_CURRENT_SNAP)
		expect(getCurrentClaimGroups(WALLET)).toEqual([])
	})
})
