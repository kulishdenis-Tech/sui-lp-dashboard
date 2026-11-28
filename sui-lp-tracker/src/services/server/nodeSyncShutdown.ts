/**
 * Release Node handles that keep oneshot CLIs alive after work finishes
 * (undici keep-alive pools, RPC health intervals, supabase singleton).
 */
import http from 'node:http'
import https from 'node:https'
import { resetSupabaseAdmin } from '../../../api/_lib/supabaseAdmin.js'
import { disposeDashboardRpcPool } from '@/rpc/dashboardPool'
import { disposeArbRpcPool } from '@/poolQuote/rpc/providerPool'
import { _resetDashboardGrpcClientForTests } from '@/services/suiData/createGrpcClient'
import { clearLpWalletScanSession } from '@/services/lpScanSession'

type UndiciDispatcher = { destroy?: (err?: Error) => Promise<void> | void }
type UndiciBuiltin = { getGlobalDispatcher?: () => UndiciDispatcher }

async function destroyUndiciDispatcher(): Promise<void> {
	try {
		const getBuiltin = (
			process as NodeJS.Process & { getBuiltinModule?: (name: string) => unknown }
		).getBuiltinModule
		const undici = getBuiltin?.('undici') as UndiciBuiltin | undefined
		const dispatcher = undici?.getGlobalDispatcher?.()
		if (dispatcher && typeof dispatcher.destroy === 'function') {
			await dispatcher.destroy()
		}
	} catch {
		/* undici unavailable / already torn down */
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
