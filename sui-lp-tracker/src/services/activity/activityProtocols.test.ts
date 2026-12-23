import { describe, expect, it } from 'vitest'
import { interpretActivity, type RawActivityTx } from '@/services/activity/activityModel'
import { CURRENT_PROTOCOL_PACKAGE } from '@/services/activity/activityClassify'

/** Event shapes copied from the wallets' own transactions on mainnet. */
const A = '0x925efc24d39e9a1726b22ff6a869ffe107820d036d91e5a1775353c38e0644b9'
const SUI = '0x0000000000000000000000000000000000000000000000000000000000000002::sui::SUI'
const USDC = '0xdba34672e30cb065b1f93e3ab55318768fd6fef66c15942c9f7cb846e2f900e7::usdc::USDC'
const BLUE = '0xe1b45a0e641b9955a20aa0ad1c1f4ad86aad8afb07296d4085e349a50e90bdca::blue::BLUE'
const BF = '0x3492c874c1e3b3e2984e8c41b589e642d4d0a5d6459e5a9cfc2d52fd7c89c267::events::'
const NAVI = '0x1e4a13a0494d5facdbe8473e74127b838c2d446ecec0ce262e2eddafa77259cb::event::'
const ALPHA = '0xd631cd66138909636fc3f73ed75820d0c5b76332d1644608ed1c85ea2b8219b4'
const LEV = '0x042a1a418bf977d5306aa783288eebbc2e3ca9200b533fba7feda521e60d199e'
const PRICE = '0xc2d49bf5e75d2258ee5563efa527feb6155de7ac6f6bf025a23ee88cd12d5a83::oracle::PriceUpdated'

function read(events: [string, unknown][], balances: [string, string][] = [], over: Partial<RawActivityTx> = {}) {
	return interpretActivity({
		digest: 'd', checkpoint: '1', timestampMs: 1_700_000_000_000, status: 'success', sender: A, gasSponsor: A,
		gasBudget: '1', gasPrice: '1', computationCost: '660000', storageCost: '19174800', storageRebate: '28899684',
		balanceChanges: balances.map(([coinType, amount]) => ({ owner: A, coinType, amount })),
		events: events.map(([type, json], i) => ({ seq: String(i), type, json })),
		objectChanges: [], balanceTruncated: false, eventsTruncated: false, objectsTruncated: false, ...over,
	}, A)
}

const CLOSE: [string, unknown][] = [
	[`${BF}UserRewardCollected`, { pool_id: '0xaa', position_id: '0xbb', reward_type: SUI.slice(2), reward_amount: '1021871775' }],
	[`${BF}LiquidityRemoved`, { pool_id: '0xaa', position_id: '0xbb', coin_a_amount: '0', coin_b_amount: '222586542' }],
	[`${BF}UserFeeCollected`, { pool_id: '0xaa', position_id: '0xbb', coin_a_amount: '2894692608', coin_b_amount: '3004518' }],
	[`${BF}PositionClosed`, { pool_id: '0xaa', position_id: '0xbb' }],
]

describe('activity protocols', () => {
	it('names a Bluefin close and types both coins from the exact wallet change', () => {
		// 1021871775 + 2894692608 + 9064884 (gas refund) = 3925629267
		const row = read(CLOSE, [[SUI, '3925629267'], [USDC, '225591060']])
		expect(row.primaryKind).toBe('close_position')
		expect(row.activities.map((a) => a.kind)).toEqual(['claim_rewards', 'withdraw_liquidity', 'collect_fees', 'close_position'])
		const fees = row.activities.find((a) => a.kind === 'collect_fees')!
		expect(fees.actionAmounts.map((a) => a.coinType)).toEqual([SUI, USDC])
		expect(row.completeness).toBe('complete')
	})

	it('leaves Bluefin amounts untyped when the wallet change does not match them', () => {
		const row = read(CLOSE, [[SUI, '3925629268'], [USDC, '225591060']])
		const fees = row.activities.find((a) => a.kind === 'collect_fees')!
		expect(fees.actionAmounts.map((a) => a.coinType)).toEqual(['', USDC])
		expect(row.completeness).toBe('partial')
	})

	it('reads a Bluefin deposit and does not count the opened position as an unknown action', () => {
		const row = read([
			[`${BF}PositionOpened`, { pool_id: '0xaa', position_id: '0xbb' }],
			[`${BF}LiquidityProvided`, { pool_id: '0xaa', position_id: '0xbb', coin_a_amount: '5000000000', coin_b_amount: '7000000' }],
		], [[SUI, '-4990935116'], [USDC, '-7000000']])
		expect(row.activities.map((a) => a.kind)).toEqual(['add_liquidity'])
		expect(row.activities[0]!.actionAmounts.map((a) => a.coinType)).toEqual([SUI, USDC])
		expect(row.completeness).toBe('complete')
	})

	it('reads Navi supply, repay with change, and rewards with the coin from the pool event', () => {
		const supply = read([
			[PRICE, {}],
			[`${NAVI}PoolDeposit`, { sender: A, amount: '500', pool: USDC.slice(2) }],
			[`${NAVI}StateUpdated`, { user: A }],
			[`${NAVI}DepositEvent`, { reserve: 1, sender: A, amount: '500' }],
		])
		expect(supply.activities).toHaveLength(1)
		expect(supply.activities[0]).toMatchObject({ kind: 'supply', protocol: 'Navi', completeness: 'complete' })
		const repay = read([
			[`${NAVI}PoolDeposit`, { sender: A, amount: '4776869719', pool: USDC.slice(2) }],
			[`${NAVI}RepayEvent`, { sender: A, amount: '4776868205' }],
			[`${NAVI}PoolWithdraw`, { sender: A, recipient: A, amount: '1514', pool: USDC.slice(2) }],
		])
		expect(repay.activities[0]).toMatchObject({ kind: 'repay', actionAmounts: [{ coinType: USDC, amountRaw: '4776868205' }] })
		const claim = read([[`${NAVI}RewardClaimed`, { user: A, total_claimed: '48', coin_type: BLUE.slice(2) }]])
		expect(claim.activities[0]).toMatchObject({ kind: 'claim_rewards', actionAmounts: [{ coinType: BLUE, amountRaw: '48' }] })
	})

	it('reads AlphaLend out of its generic envelope', () => {
		const ev = (name: string, event: unknown): [string, unknown] => [`${ALPHA}::events::Event<${ALPHA}::alpha_lending::${name}>`, { event }]
		const row = read([
			ev('MarketDataUpdateEvent', {}),
			ev('BorrowUpdateEvent', {}),
			ev('BorrowEvent', { cointype: USDC.slice(2), position_id: '0x0380', borrow_amount: '6000000000' }),
		])
		expect(row.activities).toHaveLength(1)
		expect(row.activities[0]).toMatchObject({ kind: 'borrow', protocol: 'AlphaLend', actionAmounts: [{ coinType: USDC, amountRaw: '6000000000' }] })
		// Only bookkeeping and no action: still said to be unrecognized.
		expect(read([ev('MarketDataUpdateEvent', {})]).activities[0]).toMatchObject({ kind: 'contract_interaction', completeness: 'partial' })
	})

	it('names Multiply open and reduce, and a first Current supply is a supply', () => {
		const lev = (name: string): [string, unknown] => [`${LEV}::${name}`, { leverage_owner_cap: '0x1' }]
		const deposit: [string, unknown] = [`${CURRENT_PROTOCOL_PACKAGE}::deposit::DepositEvent`, { minter: A, deposit_asset: { name: SUI.slice(2) }, deposit_amount: '100', ctoken_amount: '90' }]
		const created: [string, unknown] = [`${CURRENT_PROTOCOL_PACKAGE}::enter_market::ObligationCreatedEvent`, { sender: A, obligation: '0x2' }]
		expect(read([created, deposit]).primaryKind).toBe('supply')
		const open = read([created, lev('leverage_obligation::LeverageObligationCreatedEvent'), [`${CURRENT_PROTOCOL_PACKAGE}::flash_loan::BorrowFlashLoanEvent`, {}], deposit, lev('leverage_swap_borrow::NewSwapBorrowEvent')])
		expect(open.primaryKind).toBe('multiply_open')
		expect(open.activities.filter((a) => a.completeness === 'partial')).toEqual([])
		expect(read([lev('leverage_borrow_swap::NewBorrowSwapEvent')]).primaryKind).toBe('multiply_increase')
		expect(read([lev('leverage_reduce_to_borrow_coin::NewReduceEvent')]).primaryKind).toBe('multiply_reduce')
	})

	it('calls an unknown route a swap only when one coin went out and one came in', () => {
		const route: [string, unknown][] = [['0xc26306::universal_router::Swap', {}]]
		const swap = read(route, [[SUI, '-990935116'], [USDC, '1500000']])
		expect(swap.activities).toHaveLength(1)
		expect(swap.activities[0]).toMatchObject({
			kind: 'swap',
			actionAmounts: [{ coinType: SUI, amountRaw: '1000000000', flow: 'out' }, { coinType: USDC, amountRaw: '1500000', flow: 'in' }],
		})
		expect(read(route, [[USDC, '1500000']]).primaryKind).toBe('contract_interaction')
	})
})
