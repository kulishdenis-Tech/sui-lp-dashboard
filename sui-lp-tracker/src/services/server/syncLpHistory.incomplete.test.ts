import { beforeEach, describe, expect, it, vi } from 'vitest'

const getLpHistoryForWallet = vi.fn()
const upsertLpHistoryRows = vi.fn(async (rows: unknown[]) => rows.length)
const fetchClosedFromAdapters = vi.fn()
const getClosedPositions = vi.fn()
const getMomentumPositions = vi.fn(async (_wallet: string) => [])
const getBluefinSpotPositions = vi.fn(async (_wallet: string) => [])
const getCetusPositions = vi.fn(async (_wallet: string) => [])
const getTurbosPositions = vi.fn(async (_wallet: string) => [])

vi.mock('../../../api/_lib/supabaseLpHistory.ts', () => ({
	getLpHistoryForWallet: (wallet: string, status?: string) => getLpHistoryForWallet(wallet, status),
	upsertLpHistoryRows: (rows: unknown[]) => upsertLpHistoryRows(rows),
	closedPositionToRow: (wallet: string, cp: { id: string; protocol: string; pair: string; events?: unknown[] }) => ({
		id: `${wallet}|${cp.id}`,
		wallet_addr: wallet,
		position_id: cp.id,
		protocol: cp.protocol,
		status: 'closed' as const,
		pair: cp.pair,
		events: cp.events ?? [],
		position: cp,
		scan_partial: false,
		opened_at: null,
		closed_at: 1,
	}),
	openEventsToRow: (
		wallet: string,
		opts: { positionId: string; protocol: string; pair: string; status?: string; events?: unknown[] },
	) => ({
		id: `${wallet}|${opts.positionId}`,
		wallet_addr: wallet,
		position_id: opts.positionId,
		protocol: opts.protocol,
		status: opts.status ?? 'open',
		pair: opts.pair,
		events: opts.events ?? [],
		position: {},
		scan_partial: false,
		opened_at: null,
		closed_at: opts.status === 'closed' ? 1 : null,
	}),
}))

vi.mock('@/services/positionService', () => ({
	fetchClosedFromAdapters: (wallet: string) => fetchClosedFromAdapters(wallet),
	getClosedPositions: (wallet: string, opts?: unknown) => getClosedPositions(wallet, opts),
}))

const positionHolder = vi.fn(async (_w: string, _id: string) => 'own')
vi.mock('@/services/positionHolder', () => ({ positionHolder: (w: string, id: string) => positionHolder(w, id) }))

vi.mock('@/services/momentumService', () => ({
	getMomentumPositions: (wallet: string) => getMomentumPositions(wallet),
}))
vi.mock('@/services/bluefinService', () => ({
	getBluefinSpotPositions: (wallet: string) => getBluefinSpotPositions(wallet),
}))
vi.mock('@/services/cetusService', () => ({
	getCetusPositions: (wallet: string) => getCetusPositions(wallet),
}))
vi.mock('@/services/cetusDlmmLazy', () => ({ getCetusDlmmPositions: async () => [] }))
vi.mock('@/services/turbosService', () => ({
	getTurbosPositions: (wallet: string) => getTurbosPositions(wallet),
}))
vi.mock('@/services/enrichment', () => ({
	enrichAllBluefinOpenPositions: async () => [],
	enrichBluefinOpenPositionWithEvents: async (p: unknown) => p,
}))
vi.mock('@/services/cetusOpenEnrichment', () => ({ enrichAllCetusOpenPositions: async () => [] }))
vi.mock('@/services/turbosLpEvents', () => ({ scanTurbosPositionEvents: async () => ({ events: [], partial: false }) }))
vi.mock('@/services/lpScanSession', () => ({
	ensureLpWalletScanSession: async () => ({}),
	clearLpWalletScanSession: () => undefined,
}))
vi.mock('@/services/eventParser', () => ({ invalidateBluefinMomentumScanCache: () => undefined }))
vi.mock('@/services/cetusLpEvents', () => ({ invalidateCetusEventCache: () => undefined }))
vi.mock('@/services/lpEventIdbCache', () => ({ deleteLpCacheEntry: async () => undefined }))
vi.mock('@/services/suiClient', () => ({
	readLpHistoryRpcCount: () => 0,
	resetLpHistoryRpcCount: () => undefined,
}))
vi.mock('@/services/lpHistoryDelta', async (importOriginal) => {
	const mod = await importOriginal<typeof import('@/services/lpHistoryDelta')>()
	return {
		...mod,
		seedProtocolDeltaCursor: async () => undefined,
	}
})

import { syncLpHistoryForWallet } from './syncLpHistory'

const WALLET = '0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'

function closedRow(id: string) {
	return {
		id: `${WALLET}|${id}`,
		positionId: id,
		protocol: 'cetus',
		status: 'closed' as const,
		pair: 'A/B',
		events: [{ type: 'close' }],
		position: {},
		scanPartial: false,
		openedAt: 1,
		closedAt: 2,
		updatedAt: null,
		lastEventTs: 2,
		syncedAt: null,
	}
}

describe('syncLpHistory incomplete closed safety', () => {
	beforeEach(() => {
		vi.clearAllMocks()
		getLpHistoryForWallet.mockImplementation(async (_w: string, status?: string) => {
			if (status === 'closed') return [closedRow('old-1'), closedRow('old-2'), closedRow('old-3')]
			return []
		})
		upsertLpHistoryRows.mockImplementation(async (rows: unknown[]) => rows.length)
		getMomentumPositions.mockResolvedValue([])
		getBluefinSpotPositions.mockResolvedValue([])
		getCetusPositions.mockResolvedValue([])
		getTurbosPositions.mockResolvedValue([])
	})

	it('truncated/incomplete → upsert only new closed rows; DB closed count does not fall', async () => {
		fetchClosedFromAdapters.mockResolvedValue({
			positions: [{ id: 'new-only', protocol: 'cetus', pair: 'A/B' }],
			incomplete: true,
			reason: 'truncated',
		})
		getClosedPositions.mockResolvedValue({
			positions: [
				{
					id: 'new-only',
					protocol: 'cetus',
					pair: 'A/B',
					tokenA: 'A',
					tokenB: 'B',
					fee: 0,
					depositedUSD: 1,
					closedValueUSD: 1,
					pnlUSD: 0,
					pnlPct: 0,
					totalFeesCollectedUSD: 0,
					estimatedIL_USD: 0,
					openedAt: 1,
					closedAt: 2,
					daysOpen: 1,
					events: [],
				},
			],
			incomplete: true,
			reason: 'truncated',
		})

		const before = (await getLpHistoryForWallet(WALLET, 'closed')).length
		const r = await syncLpHistoryForWallet(WALLET)

		expect(r.ok).toBe(true)
		expect(r.incomplete).toBe(true)
		expect(r.incompleteReason).toBe('truncated')
		expect(getClosedPositions).toHaveBeenCalledWith(
			expect.any(String),
			expect.objectContaining({ onlyIds: ['new-only'] }),
		)

		const upserted = upsertLpHistoryRows.mock.calls[0]?.[0] as Array<{ position_id: string; status: string }>
		expect(upserted).toBeDefined()
		const closedUpserts = upserted.filter((row) => row.status === 'closed')
		expect(closedUpserts.map((row) => row.position_id)).toEqual(['new-only'])
		expect(closedUpserts.some((row) => row.position_id.startsWith('old-'))).toBe(false)

		const after = before + closedUpserts.length
		expect(before).toBe(3)
		expect(after).toBeGreaterThanOrEqual(before)
		expect(r.closed).toBeGreaterThanOrEqual(before)
	})

	it('incomplete empty discovery → no closed wipe upserts', async () => {
		fetchClosedFromAdapters.mockResolvedValue({
			positions: [],
			incomplete: true,
			reason: 'meta_miss',
		})
		getClosedPositions.mockResolvedValue({ positions: [], incomplete: true, reason: 'meta_miss' })

		const r = await syncLpHistoryForWallet(WALLET)
		expect(r.incomplete).toBe(true)
		expect(getClosedPositions).not.toHaveBeenCalled()
		const upserted = (upsertLpHistoryRows.mock.calls[0]?.[0] ?? []) as Array<{ status: string }>
		expect(upserted.filter((row) => row.status === 'closed')).toHaveLength(0)
		expect(r.closed).toBe(3)
	})

	it('checks version 3 rows once: a strategy vault position is taken out of the list, an own one stays', async () => {
		const liq = (type: string) => ({ type, tokenAAmount: 1, tokenBAmount: 0, totalValueUSD: 5, timestamp: 1, id: type })
		const v3 = (id: string) => ({
			...closedRow(id),
			events: [liq('add_liquidity'), liq('remove_liquidity')],
			position: { parserV: 3, repairs: 1, depositedUSD: 93406, pnlUSD: 27688, tokenAAddress: '0x2::sui::SUI' },
		})
		getLpHistoryForWallet.mockImplementation(async (_w: string, status?: string) => (status === 'closed' ? [v3('mine'), v3('vault'), v3('down')] : []))
		fetchClosedFromAdapters.mockResolvedValue({ positions: [], incomplete: false })
		positionHolder.mockImplementation(async (_w, id) => (id === 'mine' ? 'own' : id === 'vault' ? 'strategy' : 'unknown'))

		expect((await syncLpHistoryForWallet(WALLET)).ok).toBe(true)
		const rows = upsertLpHistoryRows.mock.calls[0]![0] as Array<{ position_id: string; position: Record<string, unknown> }>
		expect(rows.map((r) => r.position_id)).toEqual(['mine', 'vault'])
		expect(rows[0]!.position).toMatchObject({ parserV: 4, pnlUSD: 27688 })
		expect(rows[1]!.position).toMatchObject({ parserV: 4, notOwned: true, pnlUSD: NaN })
	})
})
