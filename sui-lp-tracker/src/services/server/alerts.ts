/**
 * Telegram alerts evaluated by the worker after each wallet refresh.
 * Pure evaluation (evaluateAlerts) + best-effort sender + atomic state file.
 * Read-only: sends messages only, never touches wallets or the autopilot.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { classifyLpBand } from '@/pages/overviewLab/overviewMetrics'
import { USDSUI_USDC_LIQUIDATION_RATE } from '@/pages/overviewLab/overviewRisk'
import type { OverviewRiskLite } from '@/services/server/overviewTypes'
import type { OpenPosition, TokenBalance } from '@/types'

export type AlertConfig = {
	hfWarn: number
	hfCrit: number
	/** Minutes a position must stay out of range before the first alert (filters flapping). */
	oorMinutes: number
	/** Re-send an active warn / crit alert after this many ms. */
	warnRepeatMs: number
	critRepeatMs: number
	/** Token move (%) within 5m or 1h that triggers a price alert (both directions). */
	pricePct: number
	priceCooldownMs: number
}

export const DEFAULT_ALERT_CONFIG: AlertConfig = {
	hfWarn: 1.3,
	hfCrit: 1.15,
	oorMinutes: 5,
	warnRepeatMs: 6 * 3600_000,
	critRepeatMs: 3600_000,
	pricePct: 5,
	priceCooldownMs: 30 * 60_000,
}

export function alertConfigFromEnv(env: NodeJS.ProcessEnv = process.env): AlertConfig {
	const num = (v: string | undefined, d: number) => {
		const n = Number(v)
		return Number.isFinite(n) && n > 0 ? n : d
	}
	const hfWarn = num(env.ALERT_HF_WARN, DEFAULT_ALERT_CONFIG.hfWarn)
	const hfCrit = Math.min(num(env.ALERT_HF_CRIT, DEFAULT_ALERT_CONFIG.hfCrit), hfWarn)
	return { ...DEFAULT_ALERT_CONFIG, hfWarn, hfCrit, oorMinutes: num(env.ALERT_OOR_MINUTES, DEFAULT_ALERT_CONFIG.oorMinutes), pricePct: num(env.ALERT_PRICE_PCT, DEFAULT_ALERT_CONFIG.pricePct) }
}

export type ActiveAlert = {
	/** First time this condition was seen in a row. */
	since: number
	/** Last successfully sent message (0 = never sent yet). */
	lastSent: number
	level?: 'warn' | 'crit'
	label: string
}

export type AlertState = {
	version: 1
	introSentAt: number
	/** key: `hf:<rowId>` | `oor:<positionId>` */
	active: Record<string, ActiveAlert>
	/** Price-move cooldowns: `${coinType}|5m|up` → last sent ms. */
	price?: Record<string, number>
}

export const EMPTY_ALERT_STATE = (): AlertState => ({ version: 1, introSentAt: 0, active: {} })

export type AlertEvaluation = {
	messages: string[]
	/** State to persist if every message is sent (commit marks lastSent). */
	state: AlertState
	/** Keys whose lastSent should be set to `now` once messages are delivered. */
	sentKeys: string[]
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

function rowLabel(r: OverviewRiskLite): string {
	return [r.protocolLabel, r.positionLabel].filter(Boolean).join(' · ')
}

function posLabel(p: OpenPosition): string {
	return `${p.protocol} ${p.pair}`
}

export function evaluateAlerts(input: {
	walletShort: string
	riskRows: readonly OverviewRiskLite[]
	positions: readonly OpenPosition[]
	prev: AlertState
	now: number
	cfg?: AlertConfig
}): AlertEvaluation {
	const cfg = input.cfg ?? DEFAULT_ALERT_CONFIG
	const { now } = input
	const active: Record<string, ActiveAlert> = {}
	const messages: string[] = []
	const sentKeys: string[] = []
	const prevActive = input.prev.active

	// Stable loops (USDSUI/USDC multiply) run at a structurally low HF by design:
	// their risk is the USDSUI/USDC peg, so they alert on the peg, never on Health Factor.
	for (const r of input.riskRows) {
		if (!r.stableLoop) continue
		const key = `peg:${r.id}`
		const was = prevActive[key]
		const rate = r.pegRate
		const level = r.pegAlert === 'p0' ? 'crit' : r.pegAlert === 'warning' ? 'warn' : null
		if (level && rate != null) {
			const escalated = was?.level === 'warn' && level === 'crit'
			const repeatMs = level === 'crit' ? cfg.critRepeatMs : cfg.warnRepeatMs
			const due = !was || was.lastSent === 0 || escalated || now - was.lastSent >= repeatMs
			active[key] = { since: was?.since ?? now, lastSent: due ? (was?.lastSent ?? 0) : was!.lastSent, level, label: rowLabel(r) }
			if (due) {
				const cushion = ((rate - USDSUI_USDC_LIQUIDATION_RATE) / rate) * 100
				messages.push(
					`${level === 'crit' ? '🚨' : '⚠️'} <b>USDSUI/USDC peg ${rate.toFixed(4)}</b> (${level === 'crit' ? 'critical' : 'warning'})\n` +
						`${esc(rowLabel(r))} · ${esc(r.walletLabel)}\nLiquidation at ${USDSUI_USDC_LIQUIDATION_RATE}, cushion ${cushion.toFixed(1)}%`,
				)
				sentKeys.push(key)
			}
		} else if (r.pegAlert === 'ok' && was && was.lastSent > 0) {
			messages.push(`✅ <b>Peg recovered</b> ${rate != null ? rate.toFixed(4) : ''}\n${esc(rowLabel(r))}`)
		} else if (was && r.pegAlert !== 'ok') {
			active[key] = was // peg unknown this cycle: keep state, say nothing
		}
	}

	// Health Factor (non-stable-loop rows only)
	for (const r of input.riskRows) {
		if (r.stableLoop) continue
		const hf = r.healthFactor
		const key = `hf:${r.id}`
		const was = prevActive[key]
		const level = hf == null || !Number.isFinite(hf) ? null : hf < cfg.hfCrit ? 'crit' : hf < cfg.hfWarn ? 'warn' : null
		// Hysteresis: stay active until HF recovers 0.05 above the warn line.
		const holds = was && hf != null && Number.isFinite(hf) && hf < cfg.hfWarn + 0.05
		if (level) {
			const escalated = was?.level === 'warn' && level === 'crit'
			const repeatMs = level === 'crit' ? cfg.critRepeatMs : cfg.warnRepeatMs
			const due = !was || was.lastSent === 0 || escalated || now - was.lastSent >= repeatMs
			active[key] = { since: was?.since ?? now, lastSent: due ? was?.lastSent ?? 0 : was!.lastSent, level, label: rowLabel(r) }
			if (due) {
				const icon = level === 'crit' ? '🚨' : '⚠️'
				messages.push(
					`${icon} <b>Health Factor ${hf!.toFixed(2)}</b> (${level === 'crit' ? 'critical' : 'low'})\n` +
						`${esc(rowLabel(r))} · ${esc(r.walletLabel)}` +
						(r.suiLiquidationPriceUSD ? `\nLiquidation SUI ≈ $${r.suiLiquidationPriceUSD.toFixed(3)}` : ''),
				)
				sentKeys.push(key)
			}
		} else if (holds) {
			active[key] = was!
		} else if (was && was.lastSent > 0) {
			messages.push(`✅ <b>Health Factor recovered</b> ${hf != null ? hf.toFixed(2) : ''}\n${esc(rowLabel(r))}`)
		}
	}

	// LP range
	const live = new Set<string>()
	for (const p of input.positions) {
		const band = classifyLpBand(p)
		if (band !== 'above' && band !== 'below') continue
		const key = `oor:${p.id}`
		live.add(key)
		const was = prevActive[key]
		const since = was?.since ?? now
		const entry: ActiveAlert = { since, lastSent: was?.lastSent ?? 0, label: posLabel(p) }
		active[key] = entry
		if (entry.lastSent === 0 && now - since >= cfg.oorMinutes * 60_000) {
			messages.push(`📉 <b>Out of range (${band === 'above' ? 'above' : 'below'})</b>\n${esc(posLabel(p))} · ${input.walletShort}`)
			sentKeys.push(key)
		}
	}
	for (const [key, was] of Object.entries(prevActive)) {
		if (!key.startsWith('oor:') || live.has(key)) continue
		if (was.lastSent > 0) messages.push(`🟢 <b>Back in range / closed</b>\n${esc(was.label)} · ${input.walletShort}`)
	}

	return { messages, state: { ...input.prev, active }, sentKeys }
}

/** Mark delivered keys as sent. */
export function commitAlertState(ev: AlertEvaluation, now: number): AlertState {
	const active = { ...ev.state.active }
	for (const k of ev.sentKeys) if (active[k]) active[k] = { ...active[k], lastSent: now }
	return { ...ev.state, active }
}

export function alertStatePath(overviewCacheFile: string): string {
	return overviewCacheFile.replace(/overview-cache\.json$/, 'alert-state.json')
}

export function readAlertState(file: string): AlertState {
	try {
		const p = JSON.parse(readFileSync(file, 'utf8')) as Partial<AlertState>
		if (p?.version === 1 && p.active && typeof p.active === 'object') {
			return { version: 1, introSentAt: Number(p.introSentAt) || 0, active: p.active as AlertState['active'], price: (p.price && typeof p.price === 'object' ? p.price : {}) as Record<string, number> }
		}
	} catch {
		/* first run */
	}
	return EMPTY_ALERT_STATE()
}

export function writeAlertState(file: string, state: AlertState): void {
	if (!existsSync(path.dirname(file))) mkdirSync(path.dirname(file), { recursive: true })
	const tmp = `${file}.${process.pid}.${Date.now()}.tmp`
	writeFileSync(tmp, JSON.stringify(state), 'utf8')
	renameSync(tmp, file)
}

export function telegramConfigured(env: NodeJS.ProcessEnv = process.env): boolean {
	return Boolean(env.TELEGRAM_BOT_TOKEN?.trim() && env.TELEGRAM_CHAT_ID?.trim())
}

/** Best-effort send (HTML parse mode). Never throws; returns delivery success. Token is never logged. */
export async function sendTelegram(
	text: string,
	env: NodeJS.ProcessEnv = process.env,
	fetchImpl: typeof fetch = fetch,
): Promise<boolean> {
	const token = env.TELEGRAM_BOT_TOKEN?.trim()
	const chat = env.TELEGRAM_CHAT_ID?.trim()
	if (!token || !chat) return false
	try {
		const res = await fetchImpl(`https://api.telegram.org/bot${token}/sendMessage`, {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ chat_id: chat, text, parse_mode: 'HTML', disable_web_page_preview: true }),
			signal: AbortSignal.timeout(10_000),
		})
		if (!res.ok) console.error(`[alerts] telegram HTTP ${res.status}`)
		return res.ok
	} catch (e) {
		console.error('[alerts] telegram send failed:', e instanceof Error ? e.message.replace(token, '***') : 'error')
		return false
	}
}

const STABLE = /^(USDC|USDT|DAI|BUSD|FDUSD|USDZ|PYUSD|TUSD|FRAX|USDD|USDSUI|AUSD|SUIUSDT|WUSDC|WUSDT)$/i

export type PriceMoveEvaluation = { messages: string[]; price: Record<string, number> }

/**
 * Same idea as the dashboard's in-browser spike alert, but server-side and both directions:
 * wallet tokens (non-stable, held) whose OKX 5m/1h change passes the threshold; per (token, window,
 * direction) cooldown so one move is reported once per 30 min. Returns one message for the whole batch.
 */
export function evaluatePriceMoves(input: {
	tokens: readonly TokenBalance[]
	prev: Record<string, number> | undefined
	now: number
	cfg?: AlertConfig
}): PriceMoveEvaluation {
	const cfg = input.cfg ?? DEFAULT_ALERT_CONFIG
	const price: Record<string, number> = { ...(input.prev ?? {}) }
	for (const k of Object.keys(price)) if (input.now - price[k]! > cfg.priceCooldownMs * 4) delete price[k]
	const lines: string[] = []
	for (const t of input.tokens) {
		if (STABLE.test(t.symbol) || !(t.humanBalance > 0)) continue
		for (const [w, v] of [['5m', t.change5m], ['1h', t.change1h]] as const) {
			if (v == null || !Number.isFinite(v) || Math.abs(v) < cfg.pricePct) continue
			const key = `${t.coinType}|${w}|${v > 0 ? 'up' : 'down'}`
			const last = price[key]
			if (last != null && input.now - last < cfg.priceCooldownMs) continue
			price[key] = input.now
			const val = Number.isFinite(t.valueUSD ?? NaN) ? ` · holding $${Math.round(t.valueUSD!).toLocaleString('en-US')}` : ''
			const px = t.priceUSD != null && Number.isFinite(t.priceUSD) ? ` · $${t.priceUSD >= 1 ? t.priceUSD.toFixed(3) : t.priceUSD.toPrecision(3)}` : ''
			lines.push(`${v > 0 ? '📈' : '📉'} <b>${esc(t.symbol)} ${v > 0 ? '+' : '−'}${Math.abs(v).toFixed(1)}%</b> (${w})${px}${val}`)
		}
	}
	return { messages: lines.length ? [lines.join('\n')] : [], price }
}
