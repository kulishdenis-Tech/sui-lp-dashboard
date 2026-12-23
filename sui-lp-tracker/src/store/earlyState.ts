/**
 * `index.html` asks the server for the wallet's state before any script is downloaded
 * (see the inline "early state" script there). This is the pick-up side.
 */
export const LAST_WALLET_KEY = 'suilp.lastWallet'
/** An answer nobody picked up by then is thrown away. */
const KEEP_MS = 20_000

export type EarlyState = { wallet: string; at: number; res: Promise<Response | null> }

declare global {
	interface Window {
		__suilpEarly?: EarlyState | null
	}
}

/** The primed response for this wallet, once. */
export function takeEarlyState(wallet: string, now = Date.now()): Promise<Response | null> | null {
	if (typeof window === 'undefined') return null
	const e = window.__suilpEarly
	if (!e || e.wallet !== wallet.toLowerCase()) return null
	window.__suilpEarly = null
	return now - e.at < KEEP_MS ? e.res : null
}

/** A connected wallet is only known after the SDK starts; remember it for the next open. */
export function rememberWallet(wallet: string): void {
	try {
		localStorage.setItem(LAST_WALLET_KEY, wallet.toLowerCase())
	} catch {
		/* private mode */
	}
}
