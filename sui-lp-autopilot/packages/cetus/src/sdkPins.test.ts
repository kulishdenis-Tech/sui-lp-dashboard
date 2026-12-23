import { describe, expect, it } from 'vitest'
import { CETUS_CLMM_MAINNET } from './clmmWhitelist.js'
import { getClmmSdk } from './sdkClmm.js'

/** The signing allowlist and the SDK that builds the transactions must point at the same contracts. */
describe('Cetus CLMM pins', () => {
	it('match the installed SDK', () => {
		const o = getClmmSdk().sdkOptions
		expect(o.clmm_pool.published_at).toBe(CETUS_CLMM_MAINNET.publishedAt)
		expect(o.integrate.published_at).toBe(CETUS_CLMM_MAINNET.integratePublishedAt)
	})
})
