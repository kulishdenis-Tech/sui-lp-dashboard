import { beforeEach, describe, expect, it, vi } from 'vitest'

const queryEvents = vi.fn()
vi.mock('@/services/suiClient', () => ({ suiClient: { queryEvents: (a: unknown) => queryEvents(a) } }))

import { clearRewardClaimCache, readLendingRewardClaims, readWalletRewardClaims } from '@/services/currentMultiplyClaims'

const OB = '0x' + '1'.repeat(64)
const ev = {
	type: '0xpkg::liquidity_mining::RewardClaimedEvent',
	parsedJson: { obligation: OB, reward_coin_type: '2::sui::SUI', reward_amount: '5' },
	timestampMs: '1700000000000',
}

describe('readWalletRewardClaims', () => {
	beforeEach(() => {
		queryEvents.mockReset()
		clearRewardClaimCache()
	})

	it('uses the typed sender+event filter and does not fall back when it finds claims', async () => {
		queryEvents.mockResolvedValueOnce({ data: [ev], hasNextPage: false, nextCursor: null })
		const r = await readWalletRewardClaims('0xowner', [OB])
		expect(queryEvents).toHaveBeenCalledTimes(1)
		expect(queryEvents.mock.calls[0]![0].query.SenderAndMoveEventType.type).toBe(
			'0xfe1d8929d13b00aaecd7642dec1c6d41cab82882a1b139efa46bf61dfd6380bf::liquidity_mining::RewardClaimedEvent',
		)
		expect(r.status).toBe('complete')
		expect(r.byObligation.get(OB)!.events).toHaveLength(1)
	})

	it('falls back to the full sender scan when the typed query is empty or fails', async () => {
		queryEvents
			.mockResolvedValueOnce({ data: [], hasNextPage: false, nextCursor: null })
			.mockResolvedValueOnce({ data: [ev], hasNextPage: false, nextCursor: null })
		const r = await readWalletRewardClaims('0xowner', [OB])
		expect(queryEvents).toHaveBeenCalledTimes(2)
		expect(queryEvents.mock.calls[1]![0].query).toEqual({ Sender: '0xowner' })
		expect(r.byObligation.get(OB)!.events).toHaveLength(1)

		queryEvents.mockReset()
		clearRewardClaimCache()
		queryEvents.mockRejectedValueOnce(new Error('bad filter')).mockResolvedValueOnce({ data: [ev], hasNextPage: false, nextCursor: null })
		const r2 = await readWalletRewardClaims('0xowner', [OB])
		expect(r2.status).toBe('complete')
	})
})

describe('readLendingRewardClaims', () => {
	const LENDING = '0x' + '2'.repeat(64)
	const claim = (obligation: string, amount: string) => ({
		...ev,
		parsedJson: { obligation, reward_coin_type: '2::sui::SUI', reward_amount: amount },
	})
	const page = (data: unknown[]) => ({ data, hasNextPage: false, nextCursor: null })
	beforeEach(() => {
		queryEvents.mockReset()
		clearRewardClaimCache()
	})

	it('leaves out vault claims made in the same transaction', async () => {
		queryEvents.mockResolvedValueOnce(page([claim(OB, '34900000000'), claim(LENDING, '3100000000')]))
		const rows = await readLendingRewardClaims('0xowner', [LENDING])
		expect(rows?.map((r) => r.amountRaw)).toEqual(['3100000000'])
	})

	it('shares one scan with the vault read', async () => {
		queryEvents.mockResolvedValueOnce(page([claim(OB, '5'), claim(LENDING, '3')]))
		await Promise.all([readLendingRewardClaims('0xowner', [LENDING]), readWalletRewardClaims('0xowner', [OB])])
		expect(queryEvents).toHaveBeenCalledTimes(1)
	})

	it('no answer from the chain is unknown, not zero', async () => {
		queryEvents.mockRejectedValue(new Error('down'))
		expect(await readLendingRewardClaims('0xowner', [LENDING])).toBeNull()
	})
})
