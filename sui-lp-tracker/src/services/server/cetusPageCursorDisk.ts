/** Node-only disk persistence for Cetus page_cap cursors between sync runs. */
import fs from 'node:fs'
import path from 'node:path'
import {
	hydrateCetusPageCursors,
	snapshotCetusPageCursors,
} from '@/services/cetusPageCursor'

function filePath(): string {
	return path.join(process.cwd(), '_local', 'cetus-page-cursor.json')
}

export function loadCetusPageCursorsFromDisk(): void {
	try {
		const raw = fs.readFileSync(filePath(), 'utf8')
		const parsed = JSON.parse(raw) as Record<string, { eventSeq: string; txDigest: string; updatedAt: number }>
		if (parsed && typeof parsed === 'object') hydrateCetusPageCursors(parsed)
	} catch {
		/* missing file is fine */
	}
}

export function saveCetusPageCursorsToDisk(): void {
	try {
		const dir = path.dirname(filePath())
		fs.mkdirSync(dir, { recursive: true })
		fs.writeFileSync(filePath(), JSON.stringify(snapshotCetusPageCursors()))
	} catch {
		/* best effort */
	}
}
