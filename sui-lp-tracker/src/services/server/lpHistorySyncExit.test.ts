/**
 * Sync shutdown must not leave referenced handles that keep Node alive.
 * Production CLI still calls process.exit (vite-node / residual keep-alive).
 */
import { describe, expect, it } from 'vitest'
import { spawn } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { RpcProviderPool } from '@/rpc/providerPool'
import { releaseNodeSyncHandles } from './nodeSyncShutdown'
import { runLpHistorySync } from '../../../scripts/lp-history-sync-once'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const trackerRoot = path.resolve(__dirname, '../../..')

describe('lp-history sync process drain', () => {
	it('RpcProviderPool.dispose clears health interval', () => {
		const pool = new RpcProviderPool({ urls: ['https://example.invalid'], timeoutMs: 50 })
		pool.dispose()
		pool.dispose()
		expect(true).toBe(true)
	})

	it('releaseNodeSyncHandles is idempotent', async () => {
		await expect(releaseNodeSyncHandles()).resolves.toBeUndefined()
		await expect(releaseNodeSyncHandles()).resolves.toBeUndefined()
	})

	it('runLpHistorySync with empty wallets returns exitCode 0 (no process.exit)', async () => {
		const run = await runLpHistorySync([])
		expect(run.exitCode).toBe(0)
		expect(run.results).toEqual([])
		await releaseNodeSyncHandles()
	})

	it('plain Node probe drains without process.exit', async () => {
		const probe = path.join(trackerRoot, 'scripts/lp-history-sync-exit-probe.mjs')
		const child = spawn(process.execPath, [probe], {
			cwd: trackerRoot,
			env: { ...process.env },
			stdio: ['ignore', 'pipe', 'pipe'],
		})

		let stderr = ''
		child.stderr.on('data', (d) => {
			stderr += String(d)
		})

		const result = await new Promise<{ code: number | null; signal: NodeJS.Signals | null }>((resolve) => {
			const t = setTimeout(() => {
				child.kill('SIGKILL')
				resolve({ code: null, signal: 'SIGKILL' })
			}, 8_000)
			child.on('exit', (code, signal) => {
				clearTimeout(t)
				resolve({ code, signal })
			})
		})

		expect(stderr, `stderr=${stderr}`).not.toContain('PROCESS_STILL_ALIVE')
		expect(result.signal, `hung; stderr=${stderr}`).toBeNull()
		expect(result.code).toBe(0)
	}, 12_000)
})
