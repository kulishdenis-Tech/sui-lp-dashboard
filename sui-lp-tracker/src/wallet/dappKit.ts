/**
 * Wallet connect/sign on the official gRPC client.
 * @see https://sdk.mystenlabs.com/sui/migrations/sui-2.0/dapp-kit
 * @see https://sdk.mystenlabs.com/dapp-kit/getting-started/react
 */
import { createDAppKit } from '@mysten/dapp-kit-react'
import { getDashboardGrpcClient } from '@/services/suiData/createGrpcClient'
import { hasOkxConnectToContinue, OKX_APP_WALLET_NAME, registerOkxConnectWallet } from '@/wallet/okxConnectWallet'

// Mobile browsers have no injected wallet: expose OKX app deep-link connect as a standard wallet.
registerOkxConnectWallet()

/** Cursor Simple Browser / Electron often breaks wallet autoConnect (Phantom ethereum clash). */
const autoConnect =
	typeof navigator === 'undefined' || !/\bElectron\b/i.test(navigator.userAgent)

export const dAppKit = createDAppKit({
	networks: ['mainnet'],
	defaultNetwork: 'mainnet',
	autoConnect,
	createClient() {
		return getDashboardGrpcClient()
	},
})

// The page was dropped while OKX had the login request: finish that login.
if (hasOkxConnectToContinue()) {
	let started = false
	const stop = dAppKit.stores.$wallets.subscribe((wallets) => {
		const wallet = wallets?.find((w) => w.name === OKX_APP_WALLET_NAME)
		if (!wallet || started) return
		started = true
		queueMicrotask(() => stop())
		dAppKit.connectWallet({ wallet }).catch(() => {})
	})
}

declare module '@mysten/dapp-kit-react' {
	interface Register {
		dAppKit: typeof dAppKit
	}
}
