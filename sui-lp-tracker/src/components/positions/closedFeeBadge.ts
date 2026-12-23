import type { ClosedPosition } from '@/types'

/** Fee tier badge. DLMM closes have no stored tier: say so instead of "0%". */
export function closedFeeBadge(c: Pick<ClosedPosition, 'fee' | 'pair'>): string | null {
	if (Number.isFinite(c.fee) && c.fee > 0) return `${(c.fee * 100).toFixed(4).replace(/\.?0+$/, '')}%`
	return c.pair?.includes('DLMM') ? 'DLMM' : null
}
