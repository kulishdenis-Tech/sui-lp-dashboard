// ── Node.js polyfills (must be first) ────────────────────────────────────────
// @alphafi/alphalend-sdk's parser.js calls `Buffer.from(str, 'base64')` which
// is a Node.js global. Inject the browser-compatible `buffer` polyfill before
// the SDK is dynamically imported in lendingService.ts.
import { Buffer } from 'buffer'
if (!globalThis.Buffer) globalThis.Buffer = Buffer
import { installBrowserFetchProxy } from '@/utils/externalFetchUrl'
installBrowserFetchProxy()

import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
// Portfolio reads, Build broadcast, and wallet connect use gRPC (`SuiGrpcClient`).
import { DAppKitProvider } from '@mysten/dapp-kit-react'
import { dAppKit } from '@/wallet/dappKit'
import './index.css'
import { BrowserRouter } from 'react-router-dom'
import App from './App.tsx'
import { ErrorBoundary } from './components/ErrorBoundary.tsx'
import { installAppUpdate } from '@/utils/appUpdate'

const queryClient = new QueryClient()

const el = document.getElementById('root')
if (!el) {
	throw new Error('Missing #root')
}

createRoot(el).render(
	<StrictMode>
		<ErrorBoundary>
			<QueryClientProvider client={queryClient}>
				<DAppKitProvider dAppKit={dAppKit}>
					<BrowserRouter>
						<App />
					</BrowserRouter>
				</DAppKitProvider>
			</QueryClientProvider>
		</ErrorBoundary>
	</StrictMode>,
)

// After a deploy an open tab may ask for a chunk that no longer exists. Load the new version instead of
// showing an error; at most once a minute, so a real outage does not loop.
window.addEventListener('vite:preloadError', (event) => {
	try {
		const last = Number(sessionStorage.getItem('suilp.chunkReload') ?? 0)
		if (Date.now() - last < 60_000) return
		sessionStorage.setItem('suilp.chunkReload', String(Date.now()))
	} catch {
		return
	}
	event.preventDefault()
	window.location.reload()
})

// First open after a deploy: move to the new version by itself.
if (import.meta.env.PROD) installAppUpdate()

// Instant re-open: cache the app shell (see public/sw.js). Production only.
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
	window.addEventListener('load', () => {
		void navigator.serviceWorker.register('/sw.js').catch(() => {})
	})
}
