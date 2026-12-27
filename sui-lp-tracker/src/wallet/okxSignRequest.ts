/**
 * The request that is now waiting in the OKX app. The page shows one panel for it (OkxSignPanel),
 * whatever started the signature: claim, manage or build.
 *
 * The SDK opens OKX with `okx://web3?stack=true`, which keeps the screen the app was on: an app left on
 * the exchange stays there and shows no request. The second try asks for the Web3 part itself.
 */
import { okxLog } from '@/wallet/okxDebugLog'

const OKX_WEB3_LINK = 'okx://web3'

export type OkxSignRequest = { cancel: () => void }

let current: OkxSignRequest | null = null
const listeners = new Set<() => void>()

function set(next: OkxSignRequest | null): void {
	if (current === next) return
	current = next
	listeners.forEach((l) => l())
}

export function getOkxSignRequest(): OkxSignRequest | null {
	return current
}

export function subscribeOkxSignRequest(listener: () => void): () => void {
	listeners.add(listener)
	return () => listeners.delete(listener)
}

/** Rejects `cancelled` when the user gives up waiting on the page; `end` removes the panel. */
export function beginOkxSignRequest(): { cancelled: Promise<never>; end: () => void } {
	let reject: (e: Error) => void = () => {}
	const cancelled = new Promise<never>((_, r) => {
		reject = r
	})
	cancelled.catch(() => {})
	const request: OkxSignRequest = {
		cancel: () => {
			okxLog('sign: cancelled on the page')
			reject(new Error('Signing cancelled'))
		},
	}
	set(request)
	return {
		cancelled,
		end: () => {
			if (current === request) set(null)
		},
	}
}

/** Needs a tap: browsers ignore app links opened without one. */
export function openOkxWeb3(): void {
	okxLog(`sign: reopening ${OKX_WEB3_LINK}`)
	window.location.href = OKX_WEB3_LINK
}
