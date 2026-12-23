/**
 * Tick ↔ price for concentrated liquidity (price = token B per 1 token A).
 * Plain floating point: the range bar and labels need 6–7 digits, and importing an SDK for two formulas
 * put 300 kB of code on the first screen. Transaction amounts are built elsewhere, from raw on-chain integers.
 */
const LOG_BASE = Math.log(1.0001)
const Q64 = 2 ** 64

export function tickToPrice(tick: number, decimalsA: number, decimalsB: number): number {
	return Math.exp(tick * LOG_BASE) * 10 ** (decimalsA - decimalsB)
}

/** `sqrtPriceX64` as stored on chain (decimal string). */
export function sqrtPriceX64ToPrice(sqrtPriceX64: string, decimalsA: number, decimalsB: number): number {
	const root = Number(sqrtPriceX64) / Q64
	return root * root * 10 ** (decimalsA - decimalsB)
}
