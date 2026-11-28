/** Base URL for same-host API when SERVER_PUBLIC_URL is set (home server / reverse proxy). */
export function deploymentOrigin(): string | null {
	if (typeof window !== 'undefined') return null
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
