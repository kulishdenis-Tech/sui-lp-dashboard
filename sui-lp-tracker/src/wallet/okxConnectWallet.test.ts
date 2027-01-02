import { beforeEach, describe, expect, it, vi } from 'vitest'
import { getWallets } from '@mysten/wallet-standard'

vi.stubGlobal('window', Object.assign(new EventTarget(), { location: { origin: 'http://localhost' } }))

const request = vi.fn()
const getTransaction = vi.fn()
vi.mock('@/services/suiData/createGrpcClient', () => ({
	getDashboardGrpcClient: () => ({ getTransaction }),
}))
const pushToast = vi.fn()
vi.mock('@/services/toastBus', () => ({ pushToast }))
const openModal = vi.fn()
let connected = false
let ended = false
const session = {
	namespaces: { sui: { accounts: ['sui:mainnet:0xabc'], extra: {} } },
}

vi.mock('@okxconnect/ui', () => ({
	THEME: { DARK: 'DARK' },
	OKXUniversalConnectUI: {
		init: async () => ({
			request,
			openModal: async (...a: unknown[]) => {
				openModal(...a)
				connected = true
			},
			connected: () => connected,
			get session() {
				return ended ? undefined : session
			},
			disconnect: async () => {
				connected = false
			},
			getUniversalProvider: () => ({}),
		}),
	},
}))

import { registerOkxConnectWallet } from './okxConnectWallet'
import { getOkxSignRequest } from './okxSignRequest'

describe('OKX Connect wallet standard adapter', () => {
	beforeEach(() => {
		request.mockReset()
		connected = false
	})

	it('registers as a Sui wallet with sign features', () => {
		registerOkxConnectWallet()
		registerOkxConnectWallet()
		const w = getWallets().get().filter((x) => x.name === 'OKX App (mobile)')
		expect(w).toHaveLength(1)
		expect(Object.keys(w[0].features)).toEqual(
			expect.arrayContaining(['standard:connect', 'sui:signTransaction', 'sui:signPersonalMessage']),
		)
	})

	it('connect opens the OKX modal and returns the Sui account', async () => {
		const w = getWallets().get().find((x) => x.name === 'OKX App (mobile)')!
		const connect = w.features['standard:connect'] as {
			connect: (i?: { silent?: boolean }) => Promise<{ accounts: { address: string }[] }>
		}
		const silent = await connect.connect({ silent: true })
		expect(silent.accounts).toHaveLength(0)
		const res = await connect.connect()
		expect(openModal).toHaveBeenCalled()
		expect(res.accounts[0].address).toBe('0xabc')
	})

	it('a silent connect with no session does not announce a change (no auto-connect loop)', async () => {
		const w = getWallets().get().find((x) => x.name === 'OKX App (mobile)')!
		await (w.features['standard:disconnect'] as { disconnect: () => Promise<void> }).disconnect()
		const changes = vi.fn()
		const off = (w.features['standard:events'] as { on: (e: string, l: () => void) => () => void }).on('change', changes)
		const connect = w.features['standard:connect'] as { connect: (i?: { silent?: boolean }) => Promise<unknown> }
		for (let i = 0; i < 5; i++) await connect.connect({ silent: true })
		expect(changes).not.toHaveBeenCalled()
		off()
	})

	it('signPersonalMessage forwards text and returns the wallet signature', async () => {
		const w = getWallets().get().find((x) => x.name === 'OKX App (mobile)')!
		request.mockResolvedValue({ result: 'SIG' })
		const f = w.features['sui:signPersonalMessage'] as {
			signPersonalMessage: (i: unknown) => Promise<{ signature: string }>
		}
		const out = await f.signPersonalMessage({ message: new TextEncoder().encode('hi'), account: {} })
		expect(out.signature).toBe('SIG')
		expect(request.mock.calls[0][0].method).toBe('sui_signPersonalMessage')
	})

	it('surfaces a wallet rejection as an error', async () => {
		const w = getWallets().get().find((x) => x.name === 'OKX App (mobile)')!
		request.mockResolvedValue({ error: { message: 'User rejected' } })
		const f = w.features['sui:signPersonalMessage'] as {
			signPersonalMessage: (i: unknown) => Promise<unknown>
		}
		await expect(
			f.signPersonalMessage({ message: new TextEncoder().encode('x'), account: {} }),
		).rejects.toThrow('User rejected')
	})

	async function builtTx() {
		const { Transaction } = await import('@mysten/sui/transactions')
		const { toBase64 } = await import('@mysten/sui/utils')
		const tx = new Transaction()
		tx.setSender('0x' + '11'.repeat(32))
		tx.setGasPrice(1000)
		tx.setGasBudget(10_000_000)
		tx.setGasPayment([
			{ objectId: '0x' + '22'.repeat(32), version: '1', digest: '11111111111111111111111111111111' },
		])
		const [c] = tx.splitCoins(tx.gas, [1])
		tx.transferObjects([c], '0x' + '11'.repeat(32))
		return toBase64(await tx.build())
	}

	function signFeature() {
		const w = getWallets().get().find((x) => x.name === 'OKX App (mobile)')!
		return w.features['sui:signTransaction'] as {
			signTransaction: (i: unknown) => Promise<{ bytes: string; signature: string }>
		}
	}

	const input = (built: string) => ({
		transaction: { toJSON: async () => built },
		account: { address: '0x' + '11'.repeat(32) },
		chain: 'sui:mainnet',
	})

	it('signs already-built bytes as given and reads the signature from chain', async () => {
		const built = await builtTx()
		request.mockResolvedValue({ result: 'DIGEST' })
		getTransaction.mockResolvedValue({ $kind: 'Transaction', Transaction: { signatures: ['SIG'] } })
		const out = await signFeature().signTransaction(input(built))
		expect(out).toEqual({ bytes: built, signature: 'SIG' })
		expect(request.mock.calls[0][0].method).toBe('sui_signAndExecuteTransactionBlock')
		expect(request.mock.calls[0][0].params.txBytes).toBe(built)
	})

	it('still completes when the wallet reply never arrives (tab was reloaded) but the tx landed', async () => {
		const built = await builtTx()
		request.mockReturnValue(new Promise(() => {}))
		getTransaction.mockResolvedValue({ $kind: 'Transaction', Transaction: { signatures: ['SIG2'] } })
		const out = await signFeature().signTransaction(input(built))
		expect(out.signature).toBe('SIG2')
	})

	it('wallet rejection is an error and is not masked by the chain watcher', async () => {
		const built = await builtTx()
		request.mockResolvedValue({ error: { message: 'User rejected' } })
		getTransaction.mockRejectedValue(new Error('not found'))
		await expect(signFeature().signTransaction(input(built))).rejects.toThrow('User rejected')
	})

	it('asks to connect again when the SDK has ended the login', async () => {
		const w = getWallets().get().find((x) => x.name === 'OKX App (mobile)')!
		await (w.features['standard:connect'] as { connect: () => Promise<unknown> }).connect()
		expect(w.accounts).toHaveLength(1)
		ended = true
		await expect(signFeature().signTransaction(input(await builtTx()))).rejects.toThrow('Connect the wallet again')
		ended = false
		expect(w.accounts).toHaveLength(0)
		expect(pushToast).toHaveBeenCalledWith('OKX login has ended', 'Connect the wallet again')
		expect(request).not.toHaveBeenCalled()
	})

	it('shows the waiting panel while OKX has the request; Cancel ends the wait', async () => {
		const built = await builtTx()
		request.mockReturnValue(new Promise(() => {}))
		getTransaction.mockRejectedValue(new Error('not found'))
		expect(getOkxSignRequest()).toBeNull()
		const p = signFeature().signTransaction(input(built))
		const outcome = expect(p).rejects.toThrow('Signing cancelled')
		await vi.waitFor(() => expect(getOkxSignRequest()).not.toBeNull())
		getOkxSignRequest()!.cancel()
		await outcome
		expect(getOkxSignRequest()).toBeNull()
	})
})
