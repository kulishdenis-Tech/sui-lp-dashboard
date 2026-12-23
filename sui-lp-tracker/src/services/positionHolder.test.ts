import { describe, expect, it, vi } from 'vitest'
import { positionHolder } from '@/services/positionHolder'

const ME = '0x' + 'a'.repeat(64)
const BOT = '0x' + 'b'.repeat(64)
const POS = '0x' + 'c'.repeat(64)
const ev = (txDigest: string, type: string, timestamp: number) => ({ txDigest, type, timestamp }) as never
const tx = (sender: string, nodes: unknown[] = [], hasNextPage = false) =>
	({ transaction: { sender: { address: sender }, effects: { objectChanges: { pageInfo: { hasNextPage }, nodes } } } }) as never
const nft = (owner: string | null) => ({
	address: POS,
	inputState: owner ? { owner: { __typename: 'AddressOwner', address: { address: owner } } } : null,
	outputState: null,
})

describe('positionHolder', () => {
	it('own: one request when the wallet opened the position', async () => {
		const request = vi.fn(async () => tx(ME))
		expect(await positionHolder(ME, POS, [ev('close', 'remove_liquidity', 9), ev('open', 'open_position', 1)], request)).toBe('own')
		expect(request.mock.calls).toEqual([['open']])
	})

	it('strategy: a bot opened it and the wallet only withdrew through the vault', async () => {
		const request = async (d: string) => (d === 'mine' ? tx(ME, [{ address: BOT, inputState: null, outputState: null }]) : tx(BOT))
		const events = [ev('bot1', 'open_position', 1), ev('bot1', 'add_liquidity', 1), ev('mine', 'remove_liquidity', 2), ev('bot2', 'remove_liquidity', 3)]
		expect(await positionHolder(ME, POS, events, request)).toBe('strategy')
		expect(await positionHolder(ME, POS, [ev('mine', 'remove_liquidity', 2)], request)).toBe('strategy')
	})

	it('own: the NFT came from another wallet and was closed here', async () => {
		const request = async (d: string) => (d === 'open' ? tx(BOT) : tx(ME, [nft(ME)]))
		expect(await positionHolder(ME, POS, [ev('open', 'open_position', 1), ev('close', 'remove_liquidity', 2)], request)).toBe('own')
		expect(await positionHolder(ME, POS, [ev('close', 'remove_liquidity', 2)], async () => tx(ME, [nft(null)]))).toBe('own')
	})

	it('unknown: chain not readable, or the list of objects is cut', async () => {
		const events = [ev('close', 'remove_liquidity', 2)]
		expect(await positionHolder(ME, POS, events, async () => { throw new Error('down') })).toBe('unknown')
		expect(await positionHolder(ME, POS, events, async () => tx(ME, [], true))).toBe('unknown')
	})
})
