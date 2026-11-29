/**
 * Telegram alerts evaluated by the worker after each wallet refresh.
 * Pure evaluation (evaluateAlerts) + best-effort sender + atomic state file.
 * Read-only: sends messages only, never touches wallets or the autopilot.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { classifyLpBand } from '@/pages/overviewLab/overviewMetrics'
import { clmmRangeFromOpenPosition } from '@/utils/tickPriceRange'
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
	/** LP range state per position id (added 2.9.0; undefined = first run, seed silently). */
	lp?: Record<string, LpRangeEntry>
	/** Price-move cooldowns: `${coinType}|5m|up` → last sent ms. */
	price?: Record<string, number>
}

export const EMPTY_ALERT_STATE = (): AlertState => ({ version: 1, introSentAt: 0, active: {} })

export type LpBand3 = 'in' | 'above' | 'below'

export type LpRangeEntry = {
	/** Last confirmed band (after debounce). */
	band: LpBand3
	/** When this band began (ms, real transition time). */
	since: number
	/** Candidate new band seen but not yet confirmed. */
	pending?: { band: LpBand3; since: number }
	label: string
	valueUSD: number
	missingSince?: number
}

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

export function kyivHM(ms: number): string {
	return new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Kyiv', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', day: '2-digit', month: '2-digit' }).format(new Date(ms)).replace(',', '')
}

function durText(ms: number): string {
	const m = Math.max(0, Math.round(ms / 60_000))
	if (m < 60) return `${m}m`
	const h = Math.floor(m / 60)
	return h < 24 ? `${h}h${m % 60 ? ` ${m % 60}m` : ''}` : `${Math.floor(h / 24)}d ${h % 24}h`
}

function px(n: number | null): string {
	if (n == null || !Number.isFinite(n)) return '?'
	return n >= 100 ? n.toFixed(0) : n >= 1 ? n.toFixed(2) : n.toFixed(4)
}

type RangeSnap = { valueUSD: number; min: number | null; max: number | null; cur: number | null }

function rangeSnapshot(p: OpenPosition): RangeSnap {
	const r = (() => {
		try {
			return clmmRangeFromOpenPosition(p)
		} catch {
			return null
		}
	})()
	const f = (n: unknown) => (typeof n === 'number' && Number.isFinite(n) ? n : null)
	return { valueUSD: f(p.currentValueUSD) ?? 0, min: f(r?.priceMin), max: f(r?.priceMax), cur: f(r?.priceCurrent) }
}

function rangeMessage(p: OpenPosition, s: RangeSnap, band: LpBand3, at: number, prevMs: number): string {
	const head = `${esc(posLabel(p))} · $${Math.round(s.valueUSD).toLocaleString('en-US')}`
	const range = `Range ${px(s.min)}–${px(s.max)} · price ${px(s.cur)}`
	if (band === 'in') {
		return `🟢 <b>LP back in range</b>\n${head}\n${range}\nEntered ${kyivHM(at)} (Kyiv) · was out ${durText(prevMs)}`
	}
	const edge = band === 'below' ? s.min : s.max
	const dist = edge != null && s.cur != null && edge > 0 ? ` (${(((s.cur - edge) / edge) * 100).toFixed(1)}% ${band === 'below' ? 'below' : 'above'} range)` : ''
	return `🔴 <b>LP out of range ${band === 'below' ? '↓' : '↑'}</b>\n${head}\nRange ${px(s.min)}–${px(s.max)} · price ${px(s.cur)}${dist}\nExited ${kyivHM(at)} (Kyiv) · was in range ${durText(prevMs)}`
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

	// LP range transitions (in <-> out). Old `oor:` keys are dropped silently.
	const lp: Record<string, LpRangeEntry> = { ...(input.prev.lp ?? {}) }
	const seeded = input.prev.lp != null // first run seeds silently: no flood for the current picture
	const debounceMs = cfg.oorMinutes * 60_000
	const seen = new Set<string>()
	for (const p of input.positions) {
		const raw = classifyLpBand(p)
		if (raw !== 'in' && raw !== 'near' && raw !== 'above' && raw !== 'below') continue
		const band: LpBand3 = raw === 'in' || raw === 'near' ? 'in' : raw
		seen.add(p.id)
		const snap = rangeSnapshot(p)
		const was = lp[p.id]
		if (!was) {
			lp[p.id] = { band, since: now, label: posLabel(p), valueUSD: snap.valueUSD }
			continue
		}
		const entry: LpRangeEntry = { ...was, label: posLabel(p), valueUSD: snap.valueUSD, missingSince: undefined }
		if (band === was.band) {
			entry.pending = undefined
		} else if ((band === 'in') !== (was.band === 'in')) {
			if (entry.pending?.band === band) {
				if (now - entry.pending.since >= debounceMs) {
					const at = entry.pending.since
					if (seeded) messages.push(rangeMessage(p, snap, band, at, at - was.since))
					entry.band = band
					entry.since = at
					entry.pending = undefined
				}
			} else {
				entry.pending = { band, since: now }
			}
		} else {
			// above <-> below without touching the range: just follow the side.
			entry.band = band
			entry.pending = undefined
		}
		lp[p.id] = entry
	}
	// Positions that vanished (closed / withdrawn / emptied) for longer than the debounce.
	for (const [id, e] of Object.entries(lp)) {
		if (seen.has(id)) continue
		const missingSince = e.missingSince ?? now
		if (now - missingSince >= debounceMs) {
			if (seeded) messages.push(`🏁 <b>LP closed / emptied</b>\n${esc(e.label)} · last $${Math.round(e.valueUSD).toLocaleString('en-US')}\nGone at ${kyivHM(missingSince)} (Kyiv) · ${input.walletShort}`)
			delete lp[id]
		} else {
			lp[id] = { ...e, missingSince }
		}
	}
	for (const k of Object.keys(active)) if (k.startsWith('oor:')) delete active[k]

	return { messages, state: { ...input.prev, active, lp }, sentKeys }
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
			return { version: 1, introSentAt: Number(p.introSentAt) || 0, active: p.active as AlertState['active'], lp: p.lp && typeof p.lp === 'object' ? (p.lp as Record<string, LpRangeEntry>) : undefined, price: (p.price && typeof p.price === 'object' ? p.price : {}) as Record<string, number> }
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
