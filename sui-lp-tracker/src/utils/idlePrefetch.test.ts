import { describe, expect, it } from 'vitest'
import { shouldPrefetch } from '@/utils/idlePrefetch'

describe('idle prefetch policy', () => {
	it('prefetches by default and on fast links', () => {
		expect(shouldPrefetch(undefined)).toBe(true)
		expect(shouldPrefetch({ effectiveType: '4g' })).toBe(true)
	})
	it('skips on Save-Data and 2g', () => {
		expect(shouldPrefetch({ saveData: true })).toBe(false)
		expect(shouldPrefetch({ effectiveType: '2g' })).toBe(false)
		expect(shouldPrefetch({ effectiveType: 'slow-2g' })).toBe(false)
	})
})
