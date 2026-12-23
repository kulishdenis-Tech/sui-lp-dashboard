import { brotliDecompressSync, gunzipSync } from 'node:zlib'
import { describe, expect, it } from 'vitest'
import { isCompressible, pickEncoding, sendBody } from './httpCompress'

function fakeRes() {
	const r = {
		headersSent: false,
		writableEnded: false,
		status: 0,
		headers: {} as Record<string, unknown>,
		body: Buffer.alloc(0),
		writeHead(s: number, h: Record<string, unknown>) {
			r.status = s
			r.headers = h
			r.headersSent = true
		},
		end(b: Buffer) {
			r.body = b
		},
	}
	return r
}

const big = JSON.stringify({ rows: Array.from({ length: 200 }, (_, i) => ({ id: i, wallet: '0xabc' })) })
const json = { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': 1 }

describe('httpCompress', () => {
	it('prefers brotli, then gzip', () => {
		expect(pickEncoding('gzip, deflate, br')).toBe('br')
		expect(pickEncoding('gzip, deflate')).toBe('gzip')
		expect(pickEncoding(undefined)).toBeNull()
	})

	it('compresses JSON and gRPC-web, not images', () => {
		expect(isCompressible('application/json')).toBe(true)
		expect(isCompressible('application/grpc-web+proto')).toBe(true)
		expect(isCompressible('image/png')).toBe(false)
	})

	it.each([
		['br', brotliDecompressSync],
		['gzip', gunzipSync],
	] as const)('sends a %s body with the right length', async (enc, inflate) => {
		const res = fakeRes()
		await sendBody({ headers: { 'accept-encoding': enc } }, res as never, 200, json, big)
		expect(res.headers['Content-Encoding']).toBe(enc)
		expect(res.headers['Content-Length']).toBe(res.body.length)
		expect(res.body.length).toBeLessThan(big.length / 4)
		expect(inflate(res.body).toString()).toBe(big)
	})

	it('leaves small and already encoded bodies alone', async () => {
		const small = fakeRes()
		await sendBody({ headers: { 'accept-encoding': 'br' } }, small as never, 200, json, '{"ok":true}')
		expect(small.headers['Content-Encoding']).toBeUndefined()
		expect(small.body.toString()).toBe('{"ok":true}')
		const encoded = fakeRes()
		await sendBody({ headers: { 'accept-encoding': 'br' } }, encoded as never, 200, { ...json, 'content-encoding': 'gzip' }, big)
		expect(encoded.body.toString()).toBe(big)
	})
})
