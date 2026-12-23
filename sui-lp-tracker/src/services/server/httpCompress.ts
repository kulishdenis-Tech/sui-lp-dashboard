/**
 * Response compression for the dashboard server. JSON from `/api/*` used to travel raw: the browser is
 * often far from the home server (Dubai ↔ Kyiv), so payload size is load time.
 */
import type { IncomingMessage, ServerResponse } from 'node:http'
import { promisify } from 'node:util'
import { brotliCompress, constants as zc, gzip } from 'node:zlib'

const brotliAsync = promisify(brotliCompress)
const gzipAsync = promisify(gzip)

/** Below this a compressed body is not worth the CPU or the extra header. */
export const MIN_COMPRESS_BYTES = 1024

export type Encoding = 'br' | 'gzip'

export function pickEncoding(acceptEncoding: string | string[] | undefined): Encoding | null {
	const ae = String(acceptEncoding ?? '')
	if (/\bbr\b/.test(ae)) return 'br'
	if (/\bgzip\b/.test(ae)) return 'gzip'
	return null
}

/** Text formats, plus gRPC-web bodies (coin types and object ids repeat a lot). */
export function isCompressible(contentType: string | undefined): boolean {
	return /json|text|javascript|xml|svg|grpc-web/i.test(contentType ?? '')
}

type HeaderBag = Record<string, string | number | string[]>

function header(headers: HeaderBag, name: string): string | undefined {
	const key = Object.keys(headers).find((k) => k.toLowerCase() === name)
	return key == null ? undefined : String(headers[key])
}

/** Write a whole body, compressed when the client accepts it. Compression runs off the main thread. */
export async function sendBody(
	req: Pick<IncomingMessage, 'headers'>,
	res: ServerResponse,
	status: number,
	headers: HeaderBag,
	body: Buffer | string,
): Promise<void> {
	const raw = typeof body === 'string' ? Buffer.from(body) : body
	const out: HeaderBag = {}
	for (const [k, v] of Object.entries(headers)) if (k.toLowerCase() !== 'content-length') out[k] = v
	const enc =
		raw.length >= MIN_COMPRESS_BYTES && isCompressible(header(headers, 'content-type')) && !header(headers, 'content-encoding')
			? pickEncoding(req.headers['accept-encoding'])
			: null
	let payload = raw
	if (enc) {
		try {
			payload =
				enc === 'br'
					? await brotliAsync(raw, { params: { [zc.BROTLI_PARAM_QUALITY]: 4 } })
					: await gzipAsync(raw, { level: 6 })
			out['Content-Encoding'] = enc
			out.Vary = 'Accept-Encoding'
		} catch {
			payload = raw
		}
	}
	if (res.headersSent || res.writableEnded) return
	out['Content-Length'] = payload.length
	res.writeHead(status, out)
	res.end(payload)
}
