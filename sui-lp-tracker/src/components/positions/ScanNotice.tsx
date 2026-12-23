/** Says what could not be read and what to do, instead of a bare "scan incomplete". */
export function ScanNotice({
	incomplete,
	reason,
	closed = false,
}: {
	incomplete: boolean
	reason: string | null
	closed?: boolean
}) {
	if (!incomplete) return null
	return (
		<p className="mb-2 text-sm text-amber-300/90" title={reason ?? undefined} role="status">
			{closed
				? 'Part of the closed history could not be read, so older positions may be missing.'
				: 'Some positions could not be read this time, so the list may be short. Refresh Data tries again.'}
		</p>
	)
}
