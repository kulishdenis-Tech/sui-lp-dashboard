import { apiUrl, deploymentOrigin } from '@/utils/deploymentOrigin'

function okxCredsFromProcess(): { key: string; secret: string; pass: string } | null {
	if (typeof process === 'undefined') return null
	const key = process.env.OKX_API_KEY ?? process.env.VITE_OKX_API_KEY
	const secret = process.env.OKX_SECRET_KEY ?? process.env.VITE_OKX_SECRET_KEY
	const pass = process.env.OKX_PASSPHRASE ?? process.env.VITE_OKX_PASSPHRASE
	if (key && secret && pass) return { key, secret, pass }
	return null
}

async function hmacSha256Base64(secret: string, message: string): Promise<string> {
	const te = new TextEncoder()
	const k = await crypto.subtle.importKey(
		'raw',
		te.encode(secret),
		{ name: 'HMAC', hash: 'SHA-256' },
		false,
		['sign'],
	)
	const sig = await crypto.subtle.sign('HMAC', k, te.encode(message))
	const b = new Uint8Array(sig)
	let s = ''
	for (let i = 0; i < b.length; i++) s += String.fromCharCode(b[i]!)
	return btoa(s)
}

/** Serverless OKX proxy, or direct signed request when no deployment origin (GHA). */
export async function okxProxyFetch(
	method: 'GET' | 'POST',
	path: string,
	bodyStr = '',
): Promise<Response> {
	if (typeof window !== 'undefined' || deploymentOrigin()) {
		return fetch(apiUrl('/api/okx'), {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ method, path, body: bodyStr }),
			signal: AbortSignal.timeout(30_000),
		})
	}

	const creds = okxCredsFromProcess()
	if (!creds) {
		return new Response(JSON.stringify({ code: '1', msg: 'OKX credentials missing' }), {
			status: 503,
			headers: { 'Content-Type': 'application/json' },
		})
	}
	const p = path.startsWith('/') ? path : `/${path}`
	const ts = new Date().toISOString()
	const pre = `${ts}${method}${p}${method === 'POST' ? bodyStr : ''}`
	const sign = await hmacSha256Base64(creds.secret, pre)
	return fetch(`https://web3.okx.com${p}`, {
		method,
		headers: {
			...(method === 'POST' ? { 'Content-Type': 'application/json' } : {}),
			'OK-ACCESS-KEY': creds.key,
			'OK-ACCESS-SIGN': sign,
			'OK-ACCESS-TIMESTAMP': ts,
			'OK-ACCESS-PASSPHRASE': creds.pass,
		},
		body: method === 'POST' ? bodyStr : undefined,
		signal: AbortSignal.timeout(30_000),
	})
}
