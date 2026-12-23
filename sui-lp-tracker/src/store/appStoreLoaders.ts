/**
 * Dynamic loaders for protocol services — keeps appStore out of the heavy SDK graph.
 * Call sites stay async; first use downloads the chunk.
 */
import type { LendingSnapshot, OpenPosition, PositionEvent } from '@/types'

export async function invalidateAllAdapterCaches(address: string): Promise<void> {
	const m = await import('@/services/adapters')
	m.invalidateAllAdapterCaches(address)
}

export async function ensureLpWalletScanSession(
	address: string,
	opts?: { forceRefresh?: boolean },
) {
	const m = await import('@/services/lpScanSession')
	return m.ensureLpWalletScanSession(address, opts)
}

export async function enrichAllBluefinOpenPositions(
	address: string,
	positions: OpenPosition[],
	opts?: Parameters<
		typeof import('@/services/enrichment').enrichAllBluefinOpenPositions
	>[2],
) {
	const m = await import('@/services/enrichment')
	return m.enrichAllBluefinOpenPositions(address, positions, opts)
}

export async function enrichBluefinOpenPositionWithEvents(
	...args: Parameters<typeof import('@/services/enrichment').enrichBluefinOpenPositionWithEvents>
) {
	const m = await import('@/services/enrichment')
	return m.enrichBluefinOpenPositionWithEvents(...args)
}

export async function getLendingPositions(
	address: string,
	opts?: { forceRefresh?: boolean },
): Promise<LendingSnapshot> {
	const m = await import('@/services/lendingService')
	return m.getLendingPositions(address, opts)
}

export async function getNaviPositions(
	address: string,
	opts?: { forceRefresh?: boolean },
): Promise<LendingSnapshot> {
	const m = await import('@/services/naviService')
	return m.getNaviPositions(address, opts)
}

export async function getCurrentPositions(address: string): Promise<LendingSnapshot> {
	const m = await import('@/services/currentService')
	return m.getCurrentPositions(address)
}

export async function getSuilendPositions(address: string): Promise<LendingSnapshot> {
	const m = await import('@/services/suilendService')
	return m.getSuilendPositions(address)
}

export async function getScallopPositions(address: string): Promise<LendingSnapshot> {
	const m = await import('@/services/scallopLendingService')
	return m.getScallopPositions(address)
}

export async function getMomentumPositions(
	address: string,
	opts?: Parameters<typeof import('@/services/momentumService').getMomentumPositions>[1],
): Promise<OpenPosition[]> {
	const m = await import('@/services/momentumService')
	return m.getMomentumPositions(address, opts)
}

export async function getBluefinSpotPositions(
	address: string,
	opts?: Parameters<typeof import('@/services/bluefinService').getBluefinSpotPositions>[1],
): Promise<OpenPosition[]> {
	const m = await import('@/services/bluefinService')
	return m.getBluefinSpotPositions(address, opts)
}

export async function hydrateBluefinUnclaimedBatch(
	...args: Parameters<typeof import('@/services/bluefinService').hydrateBluefinUnclaimedBatch>
) {
	const m = await import('@/services/bluefinService')
	return m.hydrateBluefinUnclaimedBatch(...args)
}

export async function getCetusPositions(
	address: string,
	opts?: Parameters<typeof import('@/services/cetusService').getCetusPositions>[1],
): Promise<OpenPosition[]> {
	const m = await import('@/services/cetusService')
	return m.getCetusPositions(address, opts)
}

export async function getCetusDlmmPositions(
	address: string,
	opts?: { forceRefreshPrices?: boolean },
): Promise<OpenPosition[]> {
	const m = await import('@/services/cetusDlmmLazy')
	return m.getCetusDlmmPositions(address, opts)
}

export async function getCetusVaultPositions(
	address: string,
	opts?: Parameters<typeof import('@/services/cetusVaultsService').getCetusVaultPositions>[1],
): Promise<OpenPosition[]> {
	const m = await import('@/services/cetusVaultsService')
	return m.getCetusVaultPositions(address, opts)
}

export async function getHaedalVaultPositions(
	address: string,
	opts?: Parameters<typeof import('@/services/haedalVaultsService').getHaedalVaultPositions>[1],
): Promise<OpenPosition[]> {
	const m = await import('@/services/haedalVaultsService')
	return m.getHaedalVaultPositions(address, opts)
}

export async function getHaedalLendingVaultPositions(
	address: string,
	opts?: { forceRefreshPrices?: boolean },
): Promise<OpenPosition[]> {
	const m = await import('@/services/haedalLendingVaultsService')
	return m.getHaedalLendingVaultPositions(address, opts)
}

export async function getCurrentEarnVaultPositions(address: string): Promise<OpenPosition[]> {
	const m = await import('@/services/currentEarnVaultsService')
	return m.getCurrentEarnVaultPositions(address)
}

export async function getCurrentMultiplyVaultPositions(
	address: string,
	opts?: { forceRefreshPrices?: boolean },
): Promise<OpenPosition[]> {
	const m = await import('@/services/currentMultiplyVaultsService')
	return m.getCurrentMultiplyVaultPositions(address, opts)
}

export async function readNewPositionHistory(
	...args: Parameters<typeof import('@/services/newPositionHistory').readNewPositionHistory>
) {
	const m = await import('@/services/newPositionHistory')
	return m.readNewPositionHistory(...args)
}

export async function enrichAllCetusOpenPositions(
	...args: Parameters<
		typeof import('@/services/cetusOpenEnrichment').enrichAllCetusOpenPositions
	>
) {
	const m = await import('@/services/cetusOpenEnrichment')
	return m.enrichAllCetusOpenPositions(...args)
}

export async function enrichHaedalVaultPositions(
	...args: Parameters<
		typeof import('@/services/haedalVaultEnrichment').enrichHaedalVaultPositions
	>
) {
	const m = await import('@/services/haedalVaultEnrichment')
	return m.enrichHaedalVaultPositions(...args)
}

export async function getTurbosPositions(
	address: string,
	opts?: Parameters<typeof import('@/services/turbosService').getTurbosPositions>[1],
): Promise<OpenPosition[]> {
	const m = await import('@/services/turbosService')
	return m.getTurbosPositions(address, opts)
}

export async function scanTurbosPositionEvents(
	...args: Parameters<typeof import('@/services/turbosLpEvents').scanTurbosPositionEvents>
) {
	const m = await import('@/services/turbosLpEvents')
	return m.scanTurbosPositionEvents(...args)
}

export async function invalidateCetusEventCache(address: string): Promise<void> {
	const m = await import('@/services/cetusLpEvents')
	m.invalidateCetusEventCache(address)
}

export async function getAftermathFarmsPositions(address: string): Promise<OpenPosition[]> {
	const m = await import('@/services/aftermathService')
	return m.getAftermathFarmsPositions(address)
}

export async function scanUnsupportedInventory(address: string) {
	const m = await import('@/services/unsupportedLpService')
	return m.scanUnsupportedInventory(address)
}

export async function fetchClosedFromAdapters(address: string) {
	const m = await import('@/services/positionService')
	return m.fetchClosedFromAdapters(address)
}

export async function getClosedPositions(
	address: string,
	opts?: Parameters<typeof import('@/services/positionService').getClosedPositions>[1],
) {
	const m = await import('@/services/positionService')
	return m.getClosedPositions(address, opts)
}

export type { PositionEvent }
