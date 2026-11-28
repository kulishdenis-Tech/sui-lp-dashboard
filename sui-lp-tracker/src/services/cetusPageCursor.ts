/**
 * In-process Cetus Sender page cursor (page_cap resume).
 * Cross-process persistence for Node sync: see `persistCetusPageCursorsDisk` in
 * `src/services/server/cetusPageCursorDisk.ts` (not imported from browser code).
 */
export type CetusEventPageCursor = { eventSeq: string; txDigest: string }

type Store = Record<string, CetusEventPageCursor & { updatedAt: number }>

const mem: Store = {}

/** Hydrate memory from disk (Node sync startup). */
export function hydrateCetusPageCursors(store: Store): void {
	for (const [k, v] of Object.entries(store)) {
		if (v?.eventSeq && v?.txDigest) mem[k.toLowerCase()] = { ...v }
	}
}

export function snapshotCetusPageCursors(): Store {
	return { ...mem }
}

export function loadCetusPageCursor(walletNorm: string): CetusEventPageCursor | null {
	const row = mem[walletNorm.toLowerCase()]
	if (!row?.eventSeq || !row?.txDigest) return null
	return { eventSeq: row.eventSeq, txDigest: row.txDigest }
}

export function saveCetusPageCursor(walletNorm: string, cursor: CetusEventPageCursor): void {
	mem[walletNorm.toLowerCase()] = {
		eventSeq: cursor.eventSeq,
		txDigest: cursor.txDigest,
		updatedAt: Date.now(),
	}
}

export function clearCetusPageCursor(walletNorm: string): void {
	delete mem[walletNorm.toLowerCase()]
}
