import { beforeEach, describe, expect, it, vi } from 'vitest'

const suiGraphqlRequest = vi.fn()
vi.mock('@/services/suiData/graphqlClient', () => ({
	suiGraphqlRequest: (...a: unknown[]) => suiGraphqlRequest(...a),
}))

import { _resetCetusIntegrateForTests, fetchCetusAccruedFees } from '@/services/cetusAccruedInspect'

const NEW_PKG = `0x${'9'.repeat(64)}`
const STALE = "MoveAbort in 1st command, abort code: 10, in '0x26::config::checked_package_version' (instruction 8)"
const input = {
	positionId: `0x${'1'.repeat(64)}`,
	poolId: `0x${'2'.repeat(64)}`,
	coinTypeA: '0x5::ns::NS',
	coinTypeB: '0x2::sui::SUI',
}

type Tx = { getData: () => { commands: Array<{ MoveCall?: { package: string } }> } }
const pkgOf = (tx: Tx) => tx.getData().commands[0]!.MoveCall!.package

/** Fullnode stub: only `okPkg` passes Cetus' version check. */
function client(okPkg: string) {
	const used: string[] = []
	return {
		used,
		devInspectTransactionBlock: async ({ transactionBlock }: { transactionBlock: Tx }) => {
			const pkg = pkgOf(transactionBlock)
			used.push(pkg)
			if (pkg !== okPkg) return { error: STALE, events: [] }
			return {
				events: [
					{ type: `${pkg}::fetcher_script::FetchPositionFeesEvent`, parsedJson: { fee_owned_a: '12', fee_owned_b: '34' } },
					{ type: `${pkg}::fetcher_script::FetchPositionRewardsEvent`, parsedJson: { data: ['5'] } },
				],
			}
		},
	}
}

describe('fetchCetusAccruedFees after a Cetus contract upgrade', () => {
	beforeEach(() => {
		_resetCetusIntegrateForTests()
		suiGraphqlRequest.mockReset()
	})

	it('finds the new package on-chain, retries, and keeps using it', async () => {
		suiGraphqlRequest.mockResolvedValue({ packageVersions: { nodes: [{ address: NEW_PKG }] } })
		const c = client(NEW_PKG)
		const r = await fetchCetusAccruedFees(c as never, input)
		expect(r).toEqual({ ok: true, feeOwedA: '12', feeOwedB: '34', rewardOweds: ['5'] })
		const again = await fetchCetusAccruedFees(c as never, input)
		expect(again.ok).toBe(true)
		expect(suiGraphqlRequest).toHaveBeenCalledTimes(1)
		expect(c.used.slice(1)).toEqual([NEW_PKG, NEW_PKG])
	})

	it('parallel positions share one lookup and all recover', async () => {
		suiGraphqlRequest.mockResolvedValue({ packageVersions: { nodes: [{ address: NEW_PKG }] } })
		const c = client(NEW_PKG)
		const all = await Promise.all([1, 2, 3].map(() => fetchCetusAccruedFees(c as never, input)))
		expect(all.every((r) => r.ok)).toBe(true)
		expect(suiGraphqlRequest).toHaveBeenCalledTimes(1)
	})

	it('stays unknown (not $0) when the lookup fails, and does not hammer the chain', async () => {
		suiGraphqlRequest.mockRejectedValue(new Error('offline'))
		const c = client(NEW_PKG)
		expect((await fetchCetusAccruedFees(c as never, input)).ok).toBe(false)
		expect((await fetchCetusAccruedFees(c as never, input)).ok).toBe(false)
		expect(suiGraphqlRequest).toHaveBeenCalledTimes(1)
	})
})
