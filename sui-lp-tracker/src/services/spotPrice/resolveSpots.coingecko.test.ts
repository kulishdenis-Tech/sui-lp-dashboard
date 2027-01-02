import { beforeEach, describe, expect, it, vi } from 'vitest'

const { okx, dex, cg } = vi.hoisted(() => ({ okx: vi.fn(), dex: vi.fn(), cg: vi.fn() }))
vi.mock('./okxDexApi', () => ({
	isOkxDexConfigured: () => true,
	okxPriceInfoByCoinType: okx,
	okxEthereumShortWindowForBridgedEth: async () => new Map(),
}))
vi.mock('./dexScreenerSpot', () => ({ dexScreenerPrice: dex }))
vi.mock('./aftermathSpot', () => ({ fetchAftermathBatch: async () => ({}) }))
vi.mock('./geckoSimpleBatch', () => ({ geckoTokenPricesBatch: async () => ({}) }))
vi.mock('./geckoTokenDetail', () => ({ geckoTokenDetail: async () => ({ price: null, change24h: null }) }))
vi.mock('./dexpPaprikaSpot', () => ({ dexpPaprikaPrice: async () => null }))
vi.mock('./coingecko24hBatch', async (orig) => ({
	...(await orig<typeof import('./coingecko24hBatch')>()),
	coingeckoSimpleBatch: cg,
}))

import { resolveSpots } from './resolveSpots'

const okxRow = (price: number, change24h: number | null) => ({ price, change24h, change5m: 0.1, change1h: 0.2 })
const read = (coins: string[]) => resolveSpots(coins, (ct) => ct.split('::').pop()!, { forceRefresh: true })

describe('CoinGecko in price reads', () => {
	beforeEach(() => {
		okx.mockReset().mockResolvedValue(new Map())
		dex.mockReset().mockResolvedValue(null)
		cg.mockReset().mockResolvedValue({})
	})

	it('is not asked when the DEX sources gave a price and a 24h change', async () => {
		okx.mockResolvedValue(new Map([['0xa::a::SUI', okxRow(1.5, 3)]]))
		dex.mockResolvedValue({ price: 0.02, change24h: -1, change5m: 0, change1h: 0 })
		const out = await read(['0xa::a::SUI', '0xb::b::DEEP'])
		expect(out.get('0xa::a::SUI')).toMatchObject({ price: 1.5, change24h: 3, priceSource: 'okx' })
		expect(out.get('0xb::b::DEEP')).toMatchObject({ price: 0.02, priceSource: 'dexscreener' })
		expect(cg).not.toHaveBeenCalled()
	})

	it('fills a missing 24h change, also from an older answer, and leaves the DEX price', async () => {
		okx.mockResolvedValue(new Map([['0xa::a::SUI', okxRow(1.5, null)]]))
		cg.mockResolvedValue({ sui: { usd: 9, usd_24h_change: 4, stale: true } })
		expect((await read(['0xa::a::SUI'])).get('0xa::a::SUI')).toMatchObject({ price: 1.5, change24h: 4, priceSource: 'okx' })
		expect(cg).toHaveBeenCalledWith(['sui'])
	})

	it('gives the price only when no DEX source has one, and never from an older answer', async () => {
		cg.mockResolvedValue({ sui: { usd: 1.4, usd_24h_change: 4 } })
		expect((await read(['0xa::a::SUI'])).get('0xa::a::SUI')).toMatchObject({ price: 1.4, change24h: 4, priceSource: 'coingecko' })
		cg.mockResolvedValue({ sui: { usd: 1.4, usd_24h_change: 4, stale: true } })
		expect((await read(['0xa::a::SUI'])).get('0xa::a::SUI')?.price).toBeNull()
	})
})
