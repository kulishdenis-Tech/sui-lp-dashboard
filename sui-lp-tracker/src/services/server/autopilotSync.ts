import { execFile } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, readFileSync, readlinkSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import path from 'node:path'

/**
 * Keeps the Autopilot bot on the deployed code.
 *
 * The server updater rebuilds the dashboard, but not (always) the bot, and may have no right to restart
 * its unit. The bot then keeps old contract addresses and Collect / Withdraw / Close fail. The worker
 * restarts on every deploy and runs as the same user, so it builds the bot when its source changed and
 * stops the process that predates the build; systemd (`Restart=always`) starts the new code.
 */
const PACKAGES = ['engine', 'cetus', 'db', 'bot'] as const

export type AutopilotSyncStatus = {
	v: 1
	at: number
	/** Git identity of the bot source + lockfile the last good build was made from. */
	builtKey: string | null
	builtAt: number | null
	wantedKey: string | null
	action: 'up_to_date' | 'built' | 'restarted' | 'build_failed' | 'not_running' | 'error'
	/** Last lines of the failure, for diagnosing without server access. */
	error?: string
	bot?: { pid: number; startedAt: number } | null
	/** Script the server's update unit really runs. */
	updater?: string | null
}

export type BotProcess = { pid: number; startedAt: number }

export type SyncDeps = {
	run: (cmd: string, args: string[], cwd: string) => Promise<string>
	findBot: (root: string) => BotProcess | null
	stop: (pid: number) => void
	now: () => number
}

export function autopilotSyncPath(cacheFile: string): string {
	return path.join(path.dirname(cacheFile), 'autopilot-sync.json')
}

export function readAutopilotSync(file: string): AutopilotSyncStatus | null {
	try {
		const j = JSON.parse(readFileSync(file, 'utf8')) as AutopilotSyncStatus
		return j?.v === 1 ? j : null
	} catch {
		return null
	}
}

function writeStatus(file: string, status: AutopilotSyncStatus): void {
	mkdirSync(path.dirname(file), { recursive: true })
	const tmp = `${file}.tmp`
	writeFileSync(tmp, JSON.stringify(status, null, 2))
	renameSync(tmp, file)
}

const tail = (s: string, n = 1200) => (s.length > n ? `…${s.slice(-n)}` : s)

/** Old build output moves aside first: it may belong to another user (a manual sudo build). */
async function buildBot(root: string, run: SyncDeps['run']): Promise<void> {
	const base = path.join(root, 'sui-lp-autopilot', 'packages')
	const moved: Array<[string, string]> = []
	for (const pkg of PACKAGES) {
		for (const name of ['dist', 'tsconfig.tsbuildinfo']) {
			const cur = path.join(base, pkg, name)
			const prev = `${cur}.prev`
			if (!existsSync(cur)) continue
			try {
				rmSync(prev, { recursive: true, force: true })
			} catch {
				/* not ours to delete: use a fresh name below */
			}
			const to = existsSync(prev) ? `${prev}-${Date.now()}` : prev
			renameSync(cur, to)
			moved.push([cur, to])
		}
	}
	try {
		const tsc = path.join(root, 'node_modules', 'typescript', 'bin', 'tsc')
		for (const pkg of PACKAGES) {
			await run(process.execPath, [tsc, '-p', 'tsconfig.json', '--pretty', 'false'], path.join(base, pkg))
		}
	} catch (e) {
		for (const [cur, prev] of moved) {
			rmSync(cur, { recursive: true, force: true })
			renameSync(prev, cur)
		}
		throw e
	}
}

export async function syncAutopilot(root: string, statusFile: string, deps: SyncDeps = systemDeps): Promise<AutopilotSyncStatus> {
	const prev = readAutopilotSync(statusFile)
	const status: AutopilotSyncStatus = {
		v: 1,
		at: deps.now(),
		builtKey: prev?.builtKey ?? null,
		builtAt: prev?.builtAt ?? null,
		wantedKey: null,
		action: 'up_to_date',
	}
	try {
		status.updater = await deps
			.run('systemctl', ['show', 'sui-lp-update.service', '-p', 'ExecStart', '--value'], root)
			.then((s) => s.match(/path=(\S+)/)?.[1] ?? null)
			.catch(() => null)
		const key = await deps.run('git', ['rev-parse', 'HEAD:sui-lp-autopilot', 'HEAD:package-lock.json'], root)
		status.wantedKey = key.trim().split(/\s+/).map((s) => s.slice(0, 12)).join('+')
		if (status.wantedKey !== status.builtKey) {
			try {
				await buildBot(root, deps.run)
			} catch (e) {
				status.action = 'build_failed'
				status.error = tail(e instanceof Error ? e.message : String(e))
				return status
			}
			status.builtKey = status.wantedKey
			status.builtAt = deps.now()
			status.action = 'built'
		}
		const bot = deps.findBot(root)
		status.bot = bot
		if (!bot) status.action = 'not_running'
		else if (status.builtAt != null && bot.startedAt < status.builtAt) {
			deps.stop(bot.pid)
			status.action = 'restarted'
		}
	} catch (e) {
		status.action = 'error'
		status.error = tail(e instanceof Error ? e.message : String(e))
	} finally {
		writeStatus(statusFile, status)
	}
	return status
}

/** The bot process of this checkout, owned by this user (Linux /proc). */
function findBotProcess(root: string): BotProcess | null {
	const cwd = realpathSync(path.join(root, 'sui-lp-autopilot', 'packages', 'bot'))
	const uid = process.getuid?.()
	const bootSec = Number(readFileSync('/proc/stat', 'utf8').match(/^btime (\d+)/m)?.[1] ?? 0)
	for (const name of readdirSync('/proc')) {
		if (!/^\d+$/.test(name) || Number(name) === process.pid) continue
		try {
			const dir = `/proc/${name}`
			if (statSync(dir).uid !== uid) continue
			if (!readFileSync(`${dir}/cmdline`, 'utf8').includes('dist/main.js')) continue
			if (readlinkSync(`${dir}/cwd`) !== cwd) continue
			// Field 22 (after the parenthesised name) = start time in clock ticks (100/s) since boot.
			const stat = readFileSync(`${dir}/stat`, 'utf8')
			const ticks = Number(stat.slice(stat.lastIndexOf(')') + 2).split(' ')[19])
			return { pid: Number(name), startedAt: (bootSec + ticks / 100) * 1000 }
		} catch {
			/* process ended or not readable */
		}
	}
	return null
}

export const systemDeps: SyncDeps = {
	run: (cmd, args, cwd) =>
		new Promise((resolve, reject) => {
			execFile(cmd, args, { cwd, timeout: 5 * 60_000, maxBuffer: 8 * 1024 * 1024 }, (err, stdout, stderr) => {
				if (err) reject(new Error(`${cmd} ${args.join(' ')}\n${stdout}${stderr}`.trim() || err.message))
				else resolve(stdout)
			})
		}),
	findBot: findBotProcess,
	stop: (pid) => process.kill(pid, 'SIGTERM'),
	now: () => Date.now(),
}
