import { beforeEach, describe, expect, it, vi } from 'vitest'
import { OKX_PENDING_CONNECT_KEY } from './okxPendingKey'
import {
	CONNECT_MAX_AGE_MS,
	continueOkxConnect,
	openOkxConnect,
	readPendingConnect,
	watchOkxConnect,
} from './okxPendingConnect'

const store = new Map<string, string>()
vi.stubGlobal('localStorage', {
	getItem: (k: string) => store.get(k) ?? null,
	setItem: (k: string, v: string) => void store.set(k, v),
	removeItem: (k: string) => void store.delete(k),
})

const CHAIN = 'sui:mainnet'
const KEY = { publicKey: 'aa01', secretKey: 'bb02' }

/** The parts of the SDK that the login uses, with the same order of events. */
function fakeSdk() {
	const events = new Map<string, (i: unknown) => void>()
	type ModalState = { status?: string; closeReason?: string | null }
	const modal = new Set<(s: ModalState) => void>()
	const opened: unknown[] = []
	class Manager {
		currentTopic = ''
		crypto = {
			sessionKeyPair: { publicKey: new Uint8Array(), secretKey: new Uint8Array() },
			stringifyKeypair: () => KEY,
		}
		getConnectInfo() {
			return { channelId: 'new-topic', clientId: 'new-client' }
		}
	}
	const manager = new Manager()
	const connector = { walletName: 'OKX App', openWallet: (info?: unknown) => void opened.push(info) }
	let answer: (v: unknown) => void = () => {}
	let refuse: (e: Error) => void = () => {}
	const request = () =>
		new Promise((res, rej) => {
			answer = res
			refuse = rej
			const { channelId: topic, clientId } = manager.getConnectInfo()
			events.get('okx_engine_connect_params')?.({ connectRequest: { topic, clientId } })
		})
	const connect = vi.fn(request)
	const ui = {
		getUniversalProvider: () => ({
			client: { engine: { connectionManager: manager, getAllConnectors: () => [connector] } },
			connect,
			on: (e: string, l: (i: unknown) => void) => void events.set(e, l),
		}),
		openModal: vi.fn(request),
		onModalStateChange: (cb: (s: ModalState) => void) => {
			modal.add(cb)
			return () => void modal.delete(cb)
		},
	}
	watchOkxConnect(ui)
	return {
		ui,
		manager,
		connector,
		connect,
		opened,
		events,
		answer: () => answer({}),
		refuse: () => refuse(new Error('declined')),
		closeModal: () => modal.forEach((cb) => cb({ status: 'closed', closeReason: 'action-cancelled' })),
	}
}

describe('login through the OKX app', () => {
	beforeEach(() => store.clear())

	it('keeps the request while OKX has it and drops it after the answer', async () => {
		const sdk = fakeSdk()
		const p = openOkxConnect(sdk.ui, CHAIN)
		expect(readPendingConnect()).toMatchObject({ topic: 'new-topic', key: KEY })
		sdk.answer()
		await p
		expect(store.size).toBe(0)
		// The SDK can announce the request after the answer has already come.
		sdk.events.get('okx_engine_connect_params')?.({ connectRequest: { topic: 'new-topic' } })
		expect(store.size).toBe(0)
	})

	it('a reloaded page goes on with the same topic and key, without a dialog', async () => {
		const before = fakeSdk()
		openOkxConnect(before.ui, CHAIN).catch(() => {}) // never answered: its page is gone
		const pending = readPendingConnect()!

		const after = fakeSdk()
		const p = continueOkxConnect(after.ui, CHAIN, pending)
		expect(after.connect).toHaveBeenCalledWith({
			namespaces: { sui: { chains: [CHAIN] } },
			sessionConfig: { openUniversalUrl: false },
		})
		expect(after.ui.openModal).not.toHaveBeenCalled()
		expect(after.manager.currentTopic).toBe('new-topic')
		expect([...after.manager.crypto.sessionKeyPair.publicKey]).toEqual([0xaa, 0x01])
		expect([...after.manager.crypto.sessionKeyPair.secretKey]).toEqual([0xbb, 0x02])
		// Still kept: the page can be dropped again. Its age does not start over.
		expect(readPendingConnect()).toEqual(pending)
		// The next login gets a topic of its own.
		expect(after.manager.getConnectInfo().channelId).toBe('new-topic')
		expect(Object.hasOwn(after.manager, 'getConnectInfo')).toBe(false)
		after.answer()
		await p
		expect(store.size).toBe(0)
	})

	it('forgets a request that is too old or unreadable', () => {
		store.set(OKX_PENDING_CONNECT_KEY, JSON.stringify({ topic: 't', key: KEY, ts: 1000 }))
		expect(readPendingConnect(1000 + CONNECT_MAX_AGE_MS)).not.toBeNull()
		expect(readPendingConnect(1001 + CONNECT_MAX_AGE_MS)).toBeNull()
		expect(store.size).toBe(0)
		store.set(OKX_PENDING_CONNECT_KEY, '{')
		expect(readPendingConnect()).toBeNull()
		expect(store.size).toBe(0)
	})

	it('a continued login gives up when the request is too old', async () => {
		vi.useFakeTimers()
		const sdk = fakeSdk()
		const p = continueOkxConnect(sdk.ui, CHAIN, { topic: 't', key: KEY, ts: Date.now() - CONNECT_MAX_AGE_MS + 1000 })
		const outcome = expect(p).rejects.toThrow('No answer from OKX')
		await vi.advanceTimersByTimeAsync(1001)
		await outcome
		expect(store.size).toBe(0)
		vi.useRealTimers()
	})

	it('a new login ends the old wait and keeps its own request', async () => {
		const sdk = fakeSdk()
		const first = openOkxConnect(sdk.ui, CHAIN)
		const outcome = expect(first).rejects.toThrow('Replaced')
		const second = openOkxConnect(sdk.ui, CHAIN)
		await outcome
		expect(readPendingConnect()).not.toBeNull()
		sdk.answer()
		await second
	})

	it('closing the dialog or a refusal in OKX ends the login', async () => {
		const sdk = fakeSdk()
		const closed = expect(openOkxConnect(sdk.ui, CHAIN)).rejects.toThrow('Login cancelled')
		sdk.closeModal()
		await closed
		expect(store.size).toBe(0)
		const refused = expect(openOkxConnect(sdk.ui, CHAIN)).rejects.toThrow('declined')
		sdk.refuse()
		await refused
		expect(store.size).toBe(0)
	})

	it('Retry opens the same request; a signature later opens the app as before', async () => {
		const sdk = fakeSdk()
		const p = openOkxConnect(sdk.ui, CHAIN)
		sdk.connector.openWallet()
		expect(sdk.opened).toEqual([{ connectRequest: { topic: 'new-topic', clientId: 'new-client' } }])
		sdk.answer()
		await p
		sdk.connector.openWallet()
		expect(sdk.opened[1]).toBeUndefined()
	})

	it('an SDK without these parts still works', () => {
		expect(() => watchOkxConnect({ getUniversalProvider: () => ({}), openModal: async () => null })).not.toThrow()
	})
})
