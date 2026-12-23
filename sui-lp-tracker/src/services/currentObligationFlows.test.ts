import { describe, expect, it } from 'vitest'
import { netFromFlows, parseObligationFlow, type ObligationFlow } from '@/services/currentObligationFlows'

const OB = '0xa5b932'
const USDC = '0xdba34672e30cb065b1f93e3ab55318768fd6fef66c15942c9f7cb846e2f900e7::usdc::USDC'
const PKG = '0xfe1d8929d13b00aaecd7642dec1c6d41cab82882a1b139efa46bf61dfd6380bf'

const dep = (t: number, amountRaw: bigint, shares: bigint, sharesAfter: bigint): ObligationFlow => ({
	kind: 'deposit',
	timestampMs: t,
	amountRaw,
	shares,
	sharesAfter,
})
const wd = (t: number, amountRaw: bigint, shares: bigint, sharesAfter: bigint): ObligationFlow => ({
	...dep(t, amountRaw, shares, sharesAfter),
	kind: 'withdraw',
})

describe('Current obligation flows', () => {
	it('reads the deposit event of the USDC vault', () => {
		const f = parseObligationFlow(
			{
				type: `${PKG}::deposit::DepositEvent`,
				timestampMs: '1798047043478',
				parsedJson: {
					obligation: OB,
					deposit_asset: USDC.slice(2),
					deposit_amount: '10000000000',
					ctoken_amount: '9979249966',
					total_ctoken_amount: '9979249966',
				},
			},
			OB,
			USDC,
		)
		expect(f).toEqual(dep(1798047043478, 10000000000n, 9979249966n, 9979249966n))
		expect(netFromFlows([f!], 9979249966n)).toEqual({ netRaw: 10000000000n, openedAtMs: 1798047043478 })
	})

	it('leaves out other obligations and other coins', () => {
		const json = { obligation: OB, deposit_asset: '2::sui::SUI', deposit_amount: '1', ctoken_amount: '1', total_ctoken_amount: '1' }
		const e = { type: `${PKG}::deposit::DepositEvent`, timestampMs: '1', parsedJson: json }
		expect(parseObligationFlow(e, OB, USDC)).toBeNull()
		expect(parseObligationFlow({ ...e, parsedJson: { ...json, obligation: '0x1', deposit_asset: USDC } }, OB, USDC)).toBeNull()
	})

	it('nets top-ups and withdrawals', () => {
		const flows = [wd(3, 55n, 50n, 100n), dep(1, 100n, 100n, 100n), dep(2, 52n, 50n, 150n)]
		expect(netFromFlows(flows, 100n)).toEqual({ netRaw: 97n, openedAtMs: 1 })
	})

	it('starts over when the vault was emptied and opened again', () => {
		const flows = [dep(1, 100n, 100n, 100n), wd(2, 110n, 100n, 0n), dep(3, 40n, 36n, 36n)]
		expect(netFromFlows(flows, 36n)).toEqual({ netRaw: 40n, openedAtMs: 3 })
	})

	it('answers "unknown" when an event is missing, never a smaller deposit', () => {
		// The last top-up is not indexed yet.
		expect(netFromFlows([dep(1, 100n, 100n, 100n)], 150n)).toBeNull()
		// A withdrawal in the middle is missing.
		expect(netFromFlows([dep(1, 100n, 100n, 100n), dep(3, 50n, 50n, 90n)], 90n)).toBeNull()
		// The opening deposit is out of reach.
		expect(netFromFlows([dep(3, 50n, 50n, 90n)], 90n)).toBeNull()
		expect(netFromFlows([], 90n)).toBeNull()
	})
})
