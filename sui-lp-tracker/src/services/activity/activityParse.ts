/** Small readers shared by the protocol parsers of the activity ledger. */
import { normalizeSuiAddress } from '@mysten/sui/utils'
import { normalizeCoinTypeForMatch } from '@/utils/suiCoinType'
import type { ActionAmount, ActivityKind, AmountUnit, RawActivityEvent } from '@/services/activity/activityModel'

export function addr(id: string | null | undefined): string | null {
	if (!id) return null
	try {
		return normalizeSuiAddress(id)
	} catch {
		return null
	}
}

export function intString(v: unknown): string | null {
	if (typeof v === 'bigint') return v.toString()
	if (typeof v === 'number' && Number.isSafeInteger(v)) return String(v)
	if (typeof v === 'string' && /^-?\d+$/.test(v.trim())) return v.trim()
	return null
}

export type TypeRef = { pkg: string | null; module: string; struct: string; typeArgs: string[] }

export function splitTypeArgs(raw: string): string[] {
	const args: string[] = []
	let depth = 0
	let start = 0
	for (let i = 0; i < raw.length; i++) {
		const ch = raw[i]
		if (ch === '<') depth++
		else if (ch === '>') depth--
		else if (ch === ',' && depth === 0) {
			args.push(raw.slice(start, i).trim())
			start = i + 1
		}
	}
	const tail = raw.slice(start).trim()
	if (tail) args.push(tail)
	return args
}

export function parseType(type: string): TypeRef {
	const lt = type.indexOf('<')
	const bare = lt >= 0 ? type.slice(0, lt) : type
	const args = lt >= 0 ? splitTypeArgs(type.slice(lt + 1, type.lastIndexOf('>'))) : []
	const parts = bare.split('::')
	return {
		pkg: addr(parts[0] ?? null),
		module: parts.length >= 2 ? (parts[parts.length - 2] ?? '') : '',
		struct: parts[parts.length - 1] ?? '',
		typeArgs: args.map((a) => normalizeCoinTypeForMatch(a)),
	}
}

export function coinName(v: unknown): string {
	if (typeof v === 'string' && v.includes('::')) return normalizeCoinTypeForMatch(v)
	if (v && typeof v === 'object' && 'name' in v && typeof (v as { name?: unknown }).name === 'string') {
		const name = (v as { name: string }).name
		if (name.includes('::')) return normalizeCoinTypeForMatch(name.startsWith('0x') ? name : `0x${name}`)
	}
	return ''
}

export function amt(
	coinType: string,
	amountRaw: string | null,
	role: string,
	unit: AmountUnit,
	flow: ActionAmount['flow'] = 'unknown',
): ActionAmount {
	return { coinType, amountRaw, role, unit, flow }
}

export function objectIdsFrom(event: RawActivityEvent): string[] {
	const ids = new Set<string>()
	if (event.json && typeof event.json === 'object') {
		for (const key of ['position', 'position_id', 'vault_id', 'pool_id', 'obligation', 'obligation_admin_cap', 'nft_address', 'object_id']) {
			const v = (event.json as Record<string, unknown>)[key]
			if (typeof v === 'string' && v.startsWith('0x')) ids.add(v)
		}
	}
	return [...ids]
}

const ACTOR_KEYS = ['minter', 'borrower', 'redeemer', 'repayer', 'who', 'sender', 'owner', 'recipient'] as const

export function eventActor(json: unknown): string | null {
	if (!json || typeof json !== 'object') return null
	const o = json as Record<string, unknown>
	for (const key of ACTOR_KEYS) {
		const v = o[key]
		if (typeof v === 'string' && v.startsWith('0x')) return addr(v)
	}
	return null
}

export type Parsed = {
	kind: ActivityKind
	protocol: string | null
	amounts: ActionAmount[]
	partial: boolean
	reasons: string[]
	objectIds: string[]
	actor: string | null
}
