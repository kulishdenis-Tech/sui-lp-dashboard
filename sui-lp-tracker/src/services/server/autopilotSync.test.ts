import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { readAutopilotSync, syncAutopilot, type BotProcess, type SyncDeps } from '@/services/server/autopilotSync'

let root = ''
let file = ''
const bot = (p: string) => path.join(root, 'sui-lp-autopilot/packages/bot', p)

function deps(o: { key?: string; bot?: BotProcess | null; fail?: boolean; now?: number } = {}) {
	const stop = vi.fn()
	const builds: string[] = []
	const d: SyncDeps = {
		run: async (cmd, args, cwd) => {
			if (cmd === 'git') return o.key ?? 'aaaaaaaaaaaaaaaa\nbbbbbbbbbbbbbbbb\n'
			if (cmd === 'systemctl') return '{ path=/opt/x/update.sh ; argv[]=/opt/x/update.sh ; }'
			builds.push(path.basename(cwd))
			if (o.fail) throw new Error('error TS2307: Cannot find module')
			mkdirSync(path.join(cwd, 'dist'), { recursive: true })
			writeFileSync(path.join(cwd, 'dist/main.js'), 'new')
			expect(args[1]).toBe('-p')
			return ''
		},
		findBot: () => (o.bot === undefined ? { pid: 7, startedAt: 1_000 } : o.bot),
		stop,
		now: () => o.now ?? 5_000,
	}
	return { d, stop, builds }
}

describe('syncAutopilot', () => {
	beforeEach(() => {
		root = mkdtempSync(path.join(tmpdir(), 'sync-'))
		file = path.join(root, '_local/autopilot-sync.json')
		for (const p of ['engine', 'cetus', 'db', 'bot']) mkdirSync(path.join(root, 'sui-lp-autopilot/packages', p, 'dist'), { recursive: true })
		writeFileSync(bot('dist/main.js'), 'old')
	})

	it('builds in dependency order and stops a bot older than the build', async () => {
		const { d, stop, builds } = deps()
		const s = await syncAutopilot(root, file, d)
		expect(builds).toEqual(['engine', 'cetus', 'db', 'bot'])
		expect(s).toMatchObject({ action: 'restarted', updater: '/opt/x/update.sh' })
		expect(stop).toHaveBeenCalledWith(7)
		expect(readFileSync(bot('dist/main.js'), 'utf8')).toBe('new')
	})

	it('does nothing when the source is unchanged and the bot is newer than the build', async () => {
		await syncAutopilot(root, file, deps().d)
		const { d, stop, builds } = deps({ bot: { pid: 8, startedAt: 9_000 } })
		expect((await syncAutopilot(root, file, d)).action).toBe('up_to_date')
		expect(builds).toEqual([])
		expect(stop).not.toHaveBeenCalled()
	})

	it('a failed build keeps the old code running and records why', async () => {
		const { d, stop } = deps({ fail: true })
		const s = await syncAutopilot(root, file, d)
		expect(s.action).toBe('build_failed')
		expect(stop).not.toHaveBeenCalled()
		expect(readFileSync(bot('dist/main.js'), 'utf8')).toBe('old')
		expect(existsSync(bot('dist.prev'))).toBe(false)
		expect(readAutopilotSync(file)?.error).toContain('TS2307')
	})
})
