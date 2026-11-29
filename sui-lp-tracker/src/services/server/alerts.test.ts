import { describe, expect, it } from 'vitest'
import {
	commitAlertState,
	DEFAULT_ALERT_CONFIG as CFG,
	EMPTY_ALERT_STATE,
	evaluateAlerts,
	evaluatePriceMoves,
	sendTelegram,
	telegramConfigured,
} from '@/services/server/alerts'
import type { OverviewRiskLite } from '@/services/server/overviewTypes'
import type { OpenPosition, TokenBalance } from '@/types'

const row = (hf: number | null, id = 'r1'): OverviewRiskLite => ({
	id,
	walletLabel: 'W1',
	protocolLabel: 'Suilend',
	positionLabel: 'SUI/USDC',
	healthFactor: hf,
	suiLiquidationPriceUSD: 0.5,
})
const base = { walletShort: '0x925e…44b9', positions: [] as OpenPosition[], cfg: CFG }
const T = 1_000_000_000

describe('alerts', () => {
	it('stays quiet when HF is healthy', () => {
		const ev = evaluateAlerts({ ...base, riskRows: [row(2)], prev: EMPTY_ALERT_STATE(), now: T })
		expect(ev.messages).toEqual([])
	})

	it('warns, then does not repeat until the window, escalates to crit, then recovers', () => {
		let st = EMPTY_ALERT_STATE()
		let ev = evaluateAlerts({ ...base, riskRows: [row(1.25)], prev: st, now: T })
		expect(ev.messages).toHaveLength(1)
		expect(ev.messages[0]).toContain('1.25')
		st = commitAlertState(ev, T)

		ev = evaluateAlerts({ ...base, riskRows: [row(1.25)], prev: st, now: T + 60_000 })
		expect(ev.messages).toEqual([])

		ev = evaluateAlerts({ ...base, riskRows: [row(1.1)], prev: st, now: T + 120_000 })
		expect(ev.messages[0]).toContain('critical')
		st = commitAlertState(ev, T + 120_000)

		// still inside hysteresis band (warn + 0.05): no recovery yet
		ev = evaluateAlerts({ ...base, riskRows: [row(1.33)], prev: st, now: T + 180_000 })
		expect(ev.messages.join()).not.toContain('recovered')

		ev = evaluateAlerts({ ...base, riskRows: [row(1.6)], prev: st, now: T + 240_000 })
		expect(ev.messages[0]).toContain('recovered')
	})

	it('retries when a message was not delivered (lastSent stays 0)', () => {
		const ev = evaluateAlerts({ ...base, riskRows: [row(1.2)], prev: EMPTY_ALERT_STATE(), now: T })
		// not committed → next cycle sends again
		const again = evaluateAlerts({ ...base, riskRows: [row(1.2)], prev: ev.state, now: T + 60_000 })
		expect(again.messages).toHaveLength(1)
	})

	const lpPos = (id: string, tick: number): OpenPosition =>
		({
			id,
			protocol: 'cetus',
			pair: 'SUI/USDC',
			tokenA: 'SUI',
			tokenB: 'USDC',
			tokenADecimals: 9,
			tokenBDecimals: 6,
			status: 'in_range',
			liquidity: '1000',
			tickLower: 70200,
			tickUpper: 70500,
			currentTick: tick,
			currentSqrtPrice: '0',
			currentValueUSD: 1240.4,
		}) as unknown as OpenPosition
	const IN = 70300
	const OUT = 71000

	it('LP range: seeds silently, debounces, then reports exit and return with real transition times', () => {
		const run = (prev: ReturnType<typeof evaluateAlerts>['state'], tick: number, now: number) =>
			evaluateAlerts({ ...base, riskRows: [], positions: [lpPos('p1', tick)], prev, now })
		let ev = run(EMPTY_ALERT_STATE(), OUT, T) // first run, already out of range: no flood
		expect(ev.messages).toEqual([])
		ev = run(ev.state, IN, T + 10 * 60_000) // back in: first sighting, debounce
		expect(ev.messages).toEqual([])
		ev = run(ev.state, IN, T + 16 * 60_000) // 6 min later: confirmed
		expect(ev.messages).toHaveLength(1)
		expect(ev.messages[0]).toContain('LP back in range')
		expect(ev.messages[0]).toContain('SUI/USDC')
		expect(ev.messages[0]).toContain('$1,240')
		expect(ev.messages[0]).toContain('Entered')
		expect(ev.messages[0]).toContain('was out 10m') // from seed (T) to real transition (T+10m)
		ev = run(ev.state, IN, T + 20 * 60_000)
		expect(ev.messages).toEqual([]) // no repeat
		ev = run(ev.state, OUT, T + 30 * 60_000) // exit seen, debounce
		expect(ev.messages).toEqual([])
		ev = run(ev.state, OUT, T + 36 * 60_000)
		expect(ev.messages).toHaveLength(1)
		expect(ev.messages[0]).toContain('LP out of range')
		expect(ev.messages[0]).toContain('Exited')
		expect(ev.messages[0]).toContain('was in range 20m')
	})

	it('LP range: a blip shorter than the debounce is ignored', () => {
		const run = (prev: ReturnType<typeof evaluateAlerts>['state'], tick: number, now: number) =>
			evaluateAlerts({ ...base, riskRows: [], positions: [lpPos('p1', tick)], prev, now })
		let ev = run(EMPTY_ALERT_STATE(), IN, T)
		ev = run(ev.state, OUT, T + 60_000)
		ev = run(ev.state, IN, T + 2 * 60_000)
		ev = run(ev.state, IN, T + 10 * 60_000)
		expect(ev.messages).toEqual([])
	})

	it('LP range: reports a position that disappeared after the debounce, once', () => {
		let ev = evaluateAlerts({ ...base, riskRows: [], positions: [lpPos('p1', IN)], prev: EMPTY_ALERT_STATE(), now: T })
		ev = evaluateAlerts({ ...base, riskRows: [], positions: [], prev: ev.state, now: T + 60_000 })
		expect(ev.messages).toEqual([])
		ev = evaluateAlerts({ ...base, riskRows: [], positions: [], prev: ev.state, now: T + 7 * 60_000 })
		expect(ev.messages).toHaveLength(1)
		expect(ev.messages[0]).toContain('LP closed')
		ev = evaluateAlerts({ ...base, riskRows: [], positions: [], prev: ev.state, now: T + 12 * 60_000 })
		expect(ev.messages).toEqual([])
	})

	it('stable loops alert on the peg, never on Health Factor', () => {
		const loop = (rate: number | null, alert: string | null): OverviewRiskLite => ({
			...row(1.13, 'loop'),
			stableLoop: true,
			pegRate: rate,
			pegAlert: alert,
		})
		// HF 1.13 is normal for the loop: no alert while the peg is fine.
		let ev = evaluateAlerts({ ...base, riskRows: [loop(0.999, 'ok')], prev: EMPTY_ALERT_STATE(), now: T })
		expect(ev.messages).toEqual([])
		ev = evaluateAlerts({ ...base, riskRows: [loop(0.95, 'warning')], prev: EMPTY_ALERT_STATE(), now: T })
		expect(ev.messages).toHaveLength(1)
		expect(ev.messages[0]).toContain('peg 0.9500')
		expect(ev.messages[0]).not.toContain('Health Factor')
		const st = commitAlertState(ev, T)
		ev = evaluateAlerts({ ...base, riskRows: [loop(0.92, 'p0')], prev: st, now: T + 60_000 })
		expect(ev.messages[0]).toContain('critical')
		const st2 = commitAlertState(ev, T + 60_000)
		ev = evaluateAlerts({ ...base, riskRows: [loop(0.999, 'ok')], prev: st2, now: T + 120_000 })
		expect(ev.messages[0]).toContain('Peg recovered')
	})

	it('ignores null HF', () => {
		expect(evaluateAlerts({ ...base, riskRows: [row(null)], prev: EMPTY_ALERT_STATE(), now: T }).messages).toEqual([])
	})

	it('reports telegram config and never throws on send failure', async () => {
		expect(telegramConfigured({})).toBe(false)
		expect(await sendTelegram('x', {})).toBe(false)
		const env = { TELEGRAM_BOT_TOKEN: 'SECRET:tok', TELEGRAM_CHAT_ID: '1' } as NodeJS.ProcessEnv
		const boom = (async () => {
			throw new Error('net SECRET:tok')
		}) as typeof fetch
		expect(await sendTelegram('x', env, boom)).toBe(false)
		const ok = (async () => new Response('{}', { status: 200 })) as typeof fetch
		expect(await sendTelegram('x', env, ok)).toBe(true)
	})
})

describe('price move alerts', () => {
	const tok = (symbol: string, c5: number | null, c1: number | null, bal = 10): TokenBalance =>
		({ symbol, coinType: `0x::${symbol}`, humanBalance: bal, change5m: c5, change1h: c1, priceUSD: 1.82, valueUSD: 18.2 }) as unknown as TokenBalance

	it('alerts on moves past the threshold in both directions, skips stables and empty balances', () => {
		const r = evaluatePriceMoves({
			tokens: [tok('SUI', 6.2, 1), tok('DEEP', -7.5, null), tok('USDC', 9, null), tok('WAL', 8, null, 0), tok('NS', 2, 3)],
			prev: {},
			now: T,
		})
		expect(r.messages).toHaveLength(1)
		expect(r.messages[0]).toContain('SUI +6.2%</b> (5m)')
		expect(r.messages[0]).toContain('DEEP −7.5%</b> (5m)')
		expect(r.messages[0]).not.toContain('USDC')
		expect(r.messages[0]).not.toContain('WAL')
		expect(r.messages[0]).not.toContain('NS')
	})

	it('respects the 30 min cooldown per token/window/direction', () => {
		const tokens = [tok('SUI', 6, null)]
		const first = evaluatePriceMoves({ tokens, prev: {}, now: T })
		expect(first.messages).toHaveLength(1)
		expect(evaluatePriceMoves({ tokens, prev: first.price, now: T + 10 * 60_000 }).messages).toEqual([])
		expect(evaluatePriceMoves({ tokens, prev: first.price, now: T + 31 * 60_000 }).messages).toHaveLength(1)
	})
})
