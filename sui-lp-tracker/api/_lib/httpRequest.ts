/** Local / Node request helpers for dashboard API handlers (formerly Vercel-shaped). */

export type HttpReq = {
	method?: string
	query: Record<string, string | string[] | undefined>
	headers: Record<string, string | string[] | undefined>
	body?: unknown
}

export type HttpRes = {
	setHeader(name: string, value: string): void
	status(code: number): HttpRes
	json(data: unknown): void
	send(data: string | Buffer): void
	end(): void
}

/** @deprecated Use HttpReq — kept for gradual call-site updates. */
export type VercelReq = HttpReq
/** @deprecated Use HttpRes */
export type VercelRes = HttpRes

export function q(v: string | string[] | undefined): string {
	if (Array.isArray(v)) return v[0] ?? ''
	return v ?? ''
}

/** Base URL for same-host API when SERVER_PUBLIC_URL is set. */
export function deploymentOrigin(): string | null {
	if (typeof globalThis !== 'undefined' && 'window' in globalThis) return null
	const custom = process.env.SERVER_PUBLIC_URL
	if (custom) return custom.replace(/\/$/, '')
	return null
}

export function apiUrl(path: string): string {
	const origin = deploymentOrigin()
	const p = path.startsWith('/') ? path : `/${path}`
	if (origin) return `${origin}${p}`
	return p
}
