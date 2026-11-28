/**
 * Release Node handles that keep oneshot CLIs alive after work finishes.
 *
 * Observed on prod: after sync work (~2 min) the process sat ~4m54s on idle
 * keep-alive sockets (undici honors server Keep-Alive up to keepAliveMaxTimeout)
 * then exited 0. Destroy agents + explicit process.exit avoids that drain wait.
 */
import http from 'node:http'
import https from 'node:https'
import { resetSupabaseAdmin } from '../../../api/_lib/supabaseAdmin.js'
import { disposeDashboardRpcPool } from '@/rpc/dashboardPool'
import { disposeArbRpcPool } from '@/poolQuote/rpc/providerPool'
import { _resetDashboardGrpcClientForTests } from '@/services/suiData/createGrpcClient'
import { clearLpWalletScanSession } from '@/services/lpScanSession'

type UndiciDispatcher = {
	destroy?: (err?: Error) => Promise<void> | void
	close?: () => Promise<void> | void
}
type UndiciBuiltin = {
	getGlobalDispatcher?: () => UndiciDispatcher
	setGlobalDispatcher?: (d: UndiciDispatcher) => void
	Agent?: new (opts?: Record<string, unknown>) => UndiciDispatcher
}

let syncAgent: UndiciDispatcher | null = null

function undiciBuiltin(): UndiciBuiltin | undefined {
	try {
		const getBuiltin = (
			process as NodeJS.Process & { getBuiltinModule?: (name: string) => unknown }
		).getBuiltinModule
		return getBuiltin?.('undici') as UndiciBuiltin | undefined
	} catch {
		return undefined
	}
}

/**
 * Install a short-lived undici Agent for oneshot sync so idle sockets do not
 * sit ~5 minutes waiting on CDN Keep-Alive headers.
 */
export function installSyncFetchAgent(): void {
	const undici = undiciBuiltin()
	if (!undici?.Agent || !undici.setGlobalDispatcher) return
	try {
		syncAgent = new undici.Agent({
			keepAliveTimeout: 1,
			keepAliveMaxTimeout: 1,
			connections: 32,
		})
		undici.setGlobalDispatcher(syncAgent)
	} catch {
		syncAgent = null
	}
}

async function destroyDispatcher(d: UndiciDispatcher | null | undefined): Promise<void> {
	if (!d || typeof d.destroy !== 'function') return
	try {
		await Promise.race([
			Promise.resolve(d.destroy()),
			new Promise<void>((resolve) => setTimeout(resolve, 500).unref?.()),
		])
	} catch {
		/* */
	}
}

async function destroyUndiciDispatcher(): Promise<void> {
	const undici = undiciBuiltin()
	await destroyDispatcher(syncAgent)
	syncAgent = null
	try {
		await destroyDispatcher(undici?.getGlobalDispatcher?.())
	} catch {
		/* */
	}
	// Replace with a throwaway agent that keeps nothing alive if more fetches sneak in.
	try {
		if (undici?.Agent && undici.setGlobalDispatcher) {
			const empty = new undici.Agent({ keepAliveTimeout: 1, keepAliveMaxTimeout: 1, connections: 1 })
			undici.setGlobalDispatcher(empty)
			await destroyDispatcher(empty)
		}
	} catch {
		/* */
	}
}

function destroyNodeAgents(): void {
	try {
		http.globalAgent.destroy()
	} catch {
		/* */
	}
	try {
		https.globalAgent.destroy()
	} catch {
		/* */
	}
}

export async function releaseNodeSyncHandles(): Promise<void> {
	clearLpWalletScanSession()
	disposeDashboardRpcPool()
	disposeArbRpcPool()
	_resetDashboardGrpcClientForTests()
	resetSupabaseAdmin()
	await destroyUndiciDispatcher()
	destroyNodeAgents()
}
