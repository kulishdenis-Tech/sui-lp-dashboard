/**
 * Reload-proof login through the OKX app.
 *
 * Android often drops the page while the OKX app is in front. The SDK keeps the one-time key of a login
 * request only in page memory, so after the reload the wallet's answer could not be read: the user had
 * approved in OKX and came back to a page that was not logged in. The request (its topic and key) is now
 * kept until it is answered, and the reloaded page goes on waiting for the same answer.
 *
 * The SDK itself keeps the same key in localStorage once the login is done.
 */
import { OKX_PENDING_CONNECT_KEY } from '@/wallet/okxPendingKey'
import { okxLog } from '@/wallet/okxDebugLog'

/** The relay keeps an answer for 5 minutes; the rest is for finding the request in the app. */
export const CONNECT_MAX_AGE_MS = 10 * 60_000

type KeyPairHex = { publicKey: string; secretKey: string }
export type PendingOkxConnect = {
	topic: string
	key: KeyPairHex
	ts: number
}

/** The parts of the SDK this file relies on; they are not in its public types. */
type Connector = {
	walletName?: string
	openWallet?: (info?: unknown, linkType?: unknown) => unknown
}
type Engine = {
	connectionManager: {
		getConnectInfo?: () => { channelId: string; clientId: string }
		currentTopic: string
		crypto: {
			stringifyKeypair: () => KeyPairHex
			sessionKeyPair: { publicKey: Uint8Array; secretKey: Uint8Array }
		}
	}
	getAllConnectors: () => Connector[]
}
type ConnectOpts = { namespaces: Record<string, { chains: string[] }>; sessionConfig?: { openUniversalUrl?: boolean } }
type Provider = {
	client: { engine: Engine }
	connect: (opts: ConnectOpts) => Promise<unknown>
	on: (event: string, listener: (info: unknown) => void) => void
}
type Ui = {
	getUniversalProvider: () => unknown
	openModal: (opts: never) => Promise<unknown>
	onModalStateChange?: (cb: (s: { status?: string; closeReason?: string | null }) => void) => () => void
}

function save(p: PendingOkxConnect): void {
	try {
		localStorage.setItem(OKX_PENDING_CONNECT_KEY, JSON.stringify(p))
	} catch {
		/* best-effort */
	}
}

export function clearPendingConnect(): void {
	try {
		localStorage.removeItem(OKX_PENDING_CONNECT_KEY)
	} catch {
		/* best-effort */
	}
}

export function readPendingConnect(now = Date.now()): PendingOkxConnect | null {
	try {
		const raw = localStorage.getItem(OKX_PENDING_CONNECT_KEY)
		if (!raw) return null
		const p = JSON.parse(raw) as PendingOkxConnect
		const ok =
			Boolean(p?.topic && p.key?.publicKey && p.key.secretKey) &&
			typeof p.ts === 'number' &&
			now - p.ts <= CONNECT_MAX_AGE_MS
		if (ok) return p
	} catch {
		/* unreadable: drop it */
	}
	clearPendingConnect()
	return null
}

const fromHex = (s: string) => Uint8Array.from(s.match(/../g) ?? [], (b) => parseInt(b, 16))

/** Ends the wait that is on now: a second one must not settle after it and undo its result. */
let stopWaiting: ((e: Error) => void) | null = null

/** Link parameters of the login request that is waiting on this page. */
let waitingRequest: unknown = null

/** Once per SDK instance: keep each login request, and let "Retry" open the same request again. */
export function watchOkxConnect(ui: Ui): void {
	try {
		const provider = ui.getUniversalProvider() as Provider
		const { engine } = provider.client
		provider.on('okx_engine_connect_params', (info) => {
			const topic = (info as { connectRequest?: { topic?: string } })?.connectRequest?.topic
			// The answer can come before this event: then nothing waits any more.
			if (!topic || !stopWaiting) return
			waitingRequest = info
			const prev = readPendingConnect()
			// A continued request keeps its age.
			if (prev?.topic === topic) return
			save({ topic, key: engine.connectionManager.crypto.stringifyKeypair(), ts: Date.now() })
		})
		for (const c of engine.getAllConnectors()) {
			if (!c.openWallet || !c.walletName?.startsWith('OKX')) continue
			const open = c.openWallet.bind(c)
			// The SDK's own "Retry" opens the app without the request: an app that lost it showed nothing.
			c.openWallet = (info, linkType) => {
				if (!waitingRequest) return open(info, linkType)
				okxLog(`connect: open ${c.walletName}${info ? '' : ' again'}`)
				return open(info ?? waitingRequest, linkType)
			}
		}
	} catch (e) {
		// Another SDK version: logging in still works, only not across a reload.
		okxLog(`connect: request cannot be kept (${e instanceof Error ? e.message : 'unknown'})`)
	}
}

async function waitFor(ui: Ui, work: () => Promise<unknown>, timeoutMs?: number): Promise<void> {
	stopWaiting?.(new Error('Replaced by a new login'))
	let timer: ReturnType<typeof setTimeout> | undefined
	let stop: (e: Error) => void = () => {}
	const stopped = new Promise<never>((_, reject) => {
		stop = reject
	})
	stopped.catch(() => {})
	stopWaiting = stop
	if (timeoutMs != null) timer = setTimeout(() => stop(new Error('No answer from OKX')), timeoutMs)
	const off = ui.onModalStateChange?.((s) => {
		if (s.status === 'closed' && s.closeReason === 'action-cancelled') stop(new Error('Login cancelled'))
	})
	try {
		await Promise.race([work(), stopped])
	} finally {
		clearTimeout(timer)
		off?.()
		if (stopWaiting === stop) {
			stopWaiting = null
			waitingRequest = null
			clearPendingConnect()
		}
	}
}

export function openOkxConnect(ui: Ui, chain: string): Promise<void> {
	return waitFor(ui, () => ui.openModal({ namespaces: { sui: { chains: [chain] } } } as never))
}

/** Goes on with a request from before the reload: same topic and key, and no dialog or app is opened. */
export function continueOkxConnect(ui: Ui, chain: string, pending: PendingOkxConnect): Promise<void> {
	return waitFor(
		ui,
		() => {
			const provider = ui.getUniversalProvider() as Provider
			const manager = provider.client.engine.connectionManager
			manager.getConnectInfo = () => {
				delete manager.getConnectInfo // one call only: back to the SDK's own method
				manager.crypto.sessionKeyPair = {
					publicKey: fromHex(pending.key.publicKey),
					secretKey: fromHex(pending.key.secretKey),
				}
				manager.currentTopic = pending.topic
				return { channelId: pending.topic, clientId: pending.key.publicKey }
			}
			return provider.connect({
				namespaces: { sui: { chains: [chain] } },
				sessionConfig: { openUniversalUrl: false },
			})
		},
		Math.max(0, pending.ts + CONNECT_MAX_AGE_MS - Date.now()),
	)
}
