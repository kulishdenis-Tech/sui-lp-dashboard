import { afterEach, describe, expect, it } from 'vitest'
import {
	clearCetusPageCursor,
	hydrateCetusPageCursors,
	loadCetusPageCursor,
	saveCetusPageCursor,
	snapshotCetusPageCursors,
} from './cetusPageCursor'

describe('cetusPageCursor', () => {
	afterEach(() => {
		clearCetusPageCursor('0xabc')
	})

	it('saves and loads resume cursor for page_cap', () => {
		saveCetusPageCursor('0xAbC', { eventSeq: '9', txDigest: '0xdead' })
		expect(loadCetusPageCursor('0xabc')).toEqual({ eventSeq: '9', txDigest: '0xdead' })
		const snap = snapshotCetusPageCursors()
		clearCetusPageCursor('0xabc')
		expect(loadCetusPageCursor('0xabc')).toBeNull()
		hydrateCetusPageCursors(snap)
		expect(loadCetusPageCursor('0xABC')).toEqual({ eventSeq: '9', txDigest: '0xdead' })
	})
})
