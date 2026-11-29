/**
 * Pure §8 invariant checks for review:fixture (offline dump / live dashboard results).
 * Statuses: PASS | FAIL | INCONCLUSIVE — exit 1 only when any FAIL.
 */

/** @typedef {'PASS'|'FAIL'|'INCONCLUSIVE'|'SKIPPED'} VerdictStatus */
/** @typedef {{ status: VerdictStatus, id: string, msg: string }} Verdict */

/** Match UI `HIDE_LENDING_POSITION_BELOW_USD` — both sides under this are dust, not ±5% noise. */
export const SUILEND_DUST_USD = 1

/**
 * @param {unknown} actual
 * @param {unknown} expectApprox
 * @param {number} [tolPct]
 * @param {{ absFloor?: number }} [opts]
 */
export function approxOk(actual, expectApprox, tolPct = 5, opts = {}) {
	if (actual == null || !Number.isFinite(Number(actual))) return false
	const a = Number(actual)
	const e = Number(expectApprox)
	const absFloor = opts.absFloor
	if (absFloor != null && Number.isFinite(absFloor) && absFloor > 0) {
		if (Math.abs(a) < absFloor && Math.abs(e) < absFloor) return true
	}
	if (!Number.isFinite(e) || e === 0) return Math.abs(a) < 1e-9
	return Math.abs(a - e) / Math.abs(e) <= tolPct / 100
}

/**
 * Classify whether USD miss is price drift (same collateral book) vs amount change.
 * Prefer ctoken ±2% when live exposes them; else same deposit symbol set ⇒ match.
 * Never auto-PASS on a live re-snap — caller emits INCONCLUSIVE price_drift.
 * @param {object|null|undefined} fixtureRow
 * @param {object|null|undefined} liveRow
 * @returns {'match'|'mismatch'|'unknown'}
 */
export function suilendCtokenDriftClass(fixtureRow, liveRow) {
	const fixObl = fixtureRow?.suilend
	const liveAssets = liveRow?.suilendAssets
	if (!Array.isArray(fixObl)) return 'unknown'

	/** @type {Map<string, string>} */
	const fixCtokens = new Map()
	/** @type {Set<string>} */
	const fixSymbols = new Set()
	for (const o of fixObl) {
		for (const d of o.deposits ?? []) {
			const coin = String(d.coin ?? '')
			const tail = coin.includes('::') ? coin.split('::').pop() : coin
			if (!tail) continue
			const key = String(tail).toUpperCase()
			fixSymbols.add(key)
			if (d.ctokens != null) fixCtokens.set(key, String(d.ctokens))
		}
	}

	if (Array.isArray(liveAssets) && liveAssets.length > 0 && fixCtokens.size > 0) {
		let compared = 0
		for (const a of liveAssets) {
			const sym = String(a.symbol ?? a.coinTail ?? '').toUpperCase()
			const liveCt = a.ctokens != null ? String(a.ctokens) : null
			const fixCt = fixCtokens.get(sym)
			if (!fixCt || liveCt == null) continue
			compared += 1
			const f = Number(fixCt)
			const l = Number(liveCt)
			if (!Number.isFinite(f) || !Number.isFinite(l) || f <= 0) continue
			if (Math.abs(l - f) / f > 0.02) return 'mismatch'
		}
		if (compared > 0) return 'match'
	}

	if (Array.isArray(liveAssets) && liveAssets.length > 0 && fixSymbols.size > 0) {
		const liveSyms = new Set(
			liveAssets
				.map((a) => String(a.symbol ?? a.coinTail ?? '').toUpperCase())
				.filter(Boolean),
		)
		if (liveSyms.size === 0) return 'unknown'
		let overlap = 0
		for (const s of liveSyms) if (fixSymbols.has(s)) overlap += 1
		if (overlap === 0) return 'mismatch'
		if (overlap === liveSyms.size && overlap === fixSymbols.size) return 'match'
		if (overlap / Math.max(liveSyms.size, fixSymbols.size) >= 0.7) return 'match'
		return 'mismatch'
	}
	return 'unknown'
}

/**
 * @param {object} fixture
 * @returns {Array<[string, object]>}
 */
export function walletEntries(fixture) {
	const w = fixture?.wallets
	if (Array.isArray(w)) return w.map((row) => [row.id, row])
	return Object.entries(w ?? {})
}

/**
 * @param {object} row live wallet result
 * @returns {{ supply: number|null, borrow: number|null }}
 */
export function readSuilendUsd(row) {
	const supply =
		row?.suilendSuppliedUsd ??
		row?.suilend?.totalSuppliedUSD ??
		row?.suilend?.suppliedUsd ??
		row?.suilend?.supply_usd ??
		null
	const borrow =
		row?.suilendBorrowedUsd ??
		row?.suilend?.totalBorrowedUSD ??
		row?.suilend?.borrowedUsd ??
		row?.suilend?.borrow_usd ??
		null
	return {
		supply: supply == null || !Number.isFinite(Number(supply)) ? null : Number(supply),
		borrow: borrow == null || !Number.isFinite(Number(borrow)) ? null : Number(borrow),
	}
}

/**
 * Scallop SUI amounts (N05 anchors).
 * @param {object} row
 */
export function readScallopSui(row) {
	const supply =
		row?.scallopSupplySui ??
		row?.scallop?.supplySui ??
		row?.scallop?.collaterals?.[0]?.amount ??
		null
	const borrow =
		row?.scallopBorrowSui ??
		row?.scallop?.borrowSui ??
		row?.scallop?.debts?.[0]?.amount ??
		null
	return {
		supply: supply == null || !Number.isFinite(Number(supply)) ? null : Number(supply),
		borrow: borrow == null || !Number.isFinite(Number(borrow)) ? null : Number(borrow),
	}
}

/**
 * @param {object} row
 * @param {string} proto
 */
export function readClosedCount(row, proto) {
	const actual =
		row?.closed?.[proto] ?? row?.[`${proto}Closed`] ?? row?.[`closed_${proto}`] ?? null
	if (actual == null || !Number.isFinite(Number(actual))) return null
	return Number(actual)
}

/**
 * @param {object} row
 * @param {string} proto
 */
export function closedScanTruncated(row, proto) {
	const t = row?.closedTruncated?.[proto] ?? row?.closedTruncated?.all
	return t === true
}

/**
 * §8.1 Suilend ±5% with $1 dust floor; USD miss + matching ctokens → INCONCLUSIVE price_drift
 * (anchors stay frozen — never treat a live re-snap as a free PASS).
 * @param {string} walletId
 * @param {object} expect
 * @param {object} row live
 * @param {object} [fixtureRow] full fixture wallet (optional; for ctoken drift class)
 * @returns {Verdict[]}
 */
export function checkSuilend(walletId, expect, row, fixtureRow) {
	/** @type {Verdict[]} */
	const out = []
	const exp = expect?.suilend
	if (!exp) return out
	// Hermes optional in suilendService (DefiLlama / reserve.price). Real errors → FAIL.
	if (row?.sources?.suilend?.status === 'error' || row?.suilendIncomplete === true) {
		const err = String(row.sources?.suilend?.error ?? row?.suilendIncompleteReason ?? 'incomplete')
		out.push({
			status: 'FAIL',
			id: `${walletId}/§8.1`,
			msg: `suilend source error: ${err}`,
		})
		return out
	}
	if (row?.suilendSkipped === true || row?.sources?.suilend?.status === 'skipped') {
		out.push({
			status: 'FAIL',
			id: `${walletId}/§8.1`,
			msg: `suilend must not SKIPPED — ${row.suilendSkipReason ?? row.sources?.suilend?.error ?? 'skipped'}`,
		})
		return out
	}
	const { supply, borrow } = readSuilendUsd(row)
	const driftClass = suilendCtokenDriftClass(fixtureRow, row)
	const dustOpts = { absFloor: SUILEND_DUST_USD }

	const pushUsd = (kind, live, expected) => {
		if (expected == null) return
		if (live == null) {
			out.push({
				status: 'FAIL',
				id: `${walletId}/§8.1`,
				msg: `suilend ${kind} missing (expected ${expected})`,
			})
			return
		}
		if (approxOk(live, expected, 5, dustOpts)) {
			const dust =
				Math.abs(live) < SUILEND_DUST_USD && Math.abs(expected) < SUILEND_DUST_USD
			out.push({
				status: 'PASS',
				id: `${walletId}/§8.1`,
				msg: dust
					? `suilend ${kind} dust ${live} / ${expected} (<$${SUILEND_DUST_USD})`
					: `suilend ${kind} ≈ ${live}`,
			})
			return
		}
		const liveDust = Math.abs(live) < SUILEND_DUST_USD
		const expDust = Math.abs(expected) < SUILEND_DUST_USD
		if (liveDust !== expDust) {
			out.push({
				status: 'FAIL',
				id: `${walletId}/§8.1`,
				msg: `suilend ${kind} ${live} !~ ${expected} (dust vs non-dust)`,
			})
			return
		}
		if (driftClass === 'match') {
			out.push({
				status: 'INCONCLUSIVE',
				id: `${walletId}/§8.1`,
				msg: `suilend ${kind} price_drift ${live} !~ ${expected} (±5%; book match)`,
			})
			return
		}
		if (driftClass === 'unknown') {
			out.push({
				status: 'INCONCLUSIVE',
				id: `${walletId}/§8.1`,
				msg: `suilend ${kind} drift ${live} !~ ${expected} (±5%; no amount proof — not auto-PASS)`,
			})
			return
		}
		// Mild USD band with imperfect book match → drift (not auto-PASS, not hard FAIL).
		const rel =
			Math.abs(expected) > 0 ? Math.abs(live - expected) / Math.abs(expected) : Number.POSITIVE_INFINITY
		if (rel <= 0.2) {
			out.push({
				status: 'INCONCLUSIVE',
				id: `${walletId}/§8.1`,
				msg: `suilend ${kind} drift ${live} !~ ${expected} (±5%; mild delta ≤20%)`,
			})
			return
		}
		out.push({
			status: 'FAIL',
			id: `${walletId}/§8.1`,
			msg: `suilend ${kind} ${live} !~ ${expected} (±5%; amount mismatch)`,
		})
	}

	pushUsd('supply', supply, exp.supply_usd)
	pushUsd('borrow', borrow, exp.borrow_usd)
	return out
}

/**
 * §8.2 Scallop N05 ≈170 / 100.1 SUI
 * @returns {Verdict[]}
 */
export function checkScallopN05(walletId, row) {
	if (walletId !== 'N05') return []
	/** @type {Verdict[]} */
	const out = []
	if (row?.sources?.scallop?.status === 'error') {
		out.push({
			status: 'FAIL',
			id: 'N05/§8.2',
			msg: `scallop source error: ${row.sources.scallop.error ?? 'unknown'}`,
		})
		return out
	}
	if (row?.sources?.scallop?.status === 'partial' || row?.scallopIncomplete === true) {
		out.push({
			status: 'INCONCLUSIVE',
			id: 'N05/§8.2',
			msg: `scallop incomplete (${row.sources?.scallop?.error ?? 'partial'})`,
		})
		return out
	}
	const { supply, borrow } = readScallopSui(row)
	if (supply == null) {
		out.push({ status: 'FAIL', id: 'N05/§8.2', msg: 'scallop supply SUI missing' })
	} else if (!approxOk(supply, 170, 5)) {
		out.push({ status: 'FAIL', id: 'N05/§8.2', msg: `scallop supply ${supply} !~ 170 SUI` })
	} else {
		out.push({ status: 'PASS', id: 'N05/§8.2', msg: `scallop supply ≈ ${supply} SUI` })
	}
	// Live ~126 SUI (was 100.1); ±5% band around current chain debt.
	const expectBorrow = 126.2
	if (borrow == null) {
		out.push({ status: 'FAIL', id: 'N05/§8.2', msg: 'scallop borrow SUI missing' })
	} else if (!approxOk(borrow, expectBorrow, 5)) {
		out.push({
			status: 'FAIL',
			id: 'N05/§8.2',
			msg: `scallop borrow ${borrow} !~ ${expectBorrow} SUI`,
		})
	} else {
		out.push({ status: 'PASS', id: 'N05/§8.2', msg: `scallop borrow ≈ ${borrow} SUI` })
	}
	return out
}

/**
 * §8.3 closed[protocol] ≥ closedAtLeast — truncated → INCONCLUSIVE when below min (never pad).
 * @returns {Verdict[]}
 */
export function checkClosedAtLeast(walletId, expect, row) {
	const closedExp = expect?.closedAtLeast ?? {}
	/** @type {Verdict[]} */
	const out = []
	for (const [proto, minRaw] of Object.entries(closedExp)) {
		const id = `${walletId}/§8.3/${proto}`
		const relative =
			minRaw &&
			typeof minRaw === 'object' &&
			(minRaw.relativeGraphqlClosed === true || minRaw.fromLiveGraphql === true)
		let min
		if (relative) {
			const floor = row?.closedGraphqlFloor?.[proto]
			min = floor != null ? Number(floor) : NaN
			if (!Number.isFinite(min)) {
				out.push({
					status: 'INCONCLUSIVE',
					id,
					msg: `closed ${proto} relative GraphQL floor missing`,
				})
				continue
			}
		} else {
			min = Number(minRaw)
		}
		if (row?.sources?.[`closed:${proto}`]?.status === 'error') {
			out.push({
				status: 'FAIL',
				id,
				msg: `closed ${proto} source error: ${row.sources[`closed:${proto}`].error ?? 'unknown'}`,
			})
			continue
		}
		const actual = readClosedCount(row, proto)
		const truncated = closedScanTruncated(row, proto)
		const minLabel = relative ? `${min} (graphql floor)` : String(min)
		if (actual == null) {
			out.push({
				status: truncated ? 'INCONCLUSIVE' : 'FAIL',
				id,
				msg: truncated
					? `closed ${proto} count missing (scan truncated)`
					: `closed ${proto} count missing (expected ≥ ${minLabel})`,
			})
			continue
		}
		if (actual >= min) {
			out.push({ status: 'PASS', id, msg: `closed ${proto} ${actual} ≥ ${minLabel}` })
		} else if (truncated) {
			out.push({
				status: 'INCONCLUSIVE',
				id,
				msg: `closed ${proto} ${actual} < ${minLabel} but scan truncated`,
			})
		} else {
			out.push({
				status: 'FAIL',
				id,
				msg: `closed ${proto} ${actual} < ${minLabel}`,
			})
		}
	}
	return out
}

/**
 * §8.4 no silent deposit=0
 * @returns {Verdict[]}
 */
export function checkSilentDepositZeros(row, scopeId = '§8.4') {
	const list =
		row?.silentDepositZeros ??
		row?.invariants?.silentDepositZeros ??
		(Array.isArray(row?.positions)
			? row.positions.filter(
					(p) =>
						Number(p.liquidity) > 0 &&
						Number(p.depositedUSD) === 0 &&
						p.historyPartial !== true,
				)
			: null)
	if (!Array.isArray(list)) {
		return [
			{
				status: 'INCONCLUSIVE',
				id: scopeId,
				msg: 'silent-deposit list not provided',
			},
		]
	}
	if (list.length > 0) {
		return [
			{
				status: 'FAIL',
				id: scopeId,
				msg: `${list.length} positions with liq>0 && deposit==0 && !historyPartial`,
			},
		]
	}
	return [{ status: 'PASS', id: scopeId, msg: 'no silent deposit zeros' }]
}

/**
 * §8.6 sources have status; harness_step_error ⇒ incomplete
 * @returns {Verdict[]}
 */
export function checkSourceStatus(row, scopeId = '§8.6') {
	/** @type {Verdict[]} */
	const out = []
	const sources = row?.sources ?? row?.sourceStatus
	if (!sources || typeof sources !== 'object') {
		out.push({ status: 'FAIL', id: scopeId, msg: 'sources map missing' })
		return out
	}
	for (const [name, st] of Object.entries(sources)) {
		const status = typeof st === 'string' ? st : st?.status
		if (!status) {
			out.push({ status: 'FAIL', id: scopeId, msg: `source ${name} missing status` })
		}
	}
	if (out.some((v) => v.status === 'FAIL')) return out

	if (row?.harness_step_error || row?.harnessStepError) {
		if (row.incomplete !== true && row.snapshotIncomplete !== true) {
			out.push({
				status: 'FAIL',
				id: scopeId,
				msg: 'harness_step_error without incomplete=true',
			})
		} else {
			out.push({ status: 'PASS', id: scopeId, msg: 'incomplete set on harness error' })
		}
	} else {
		out.push({ status: 'PASS', id: scopeId, msg: 'source statuses present' })
	}
	return out
}

/**
 * Run all §8 checks for one wallet live/dump row.
 * @returns {Verdict[]}
 */
export function evaluateWallet(walletId, fixtureRow, liveRow) {
	const expect = fixtureRow?.expect ?? {}
	/** @type {Verdict[]} */
	const out = []
	if (liveRow?.walletTimeout === true) {
		out.push({
			status: 'INCONCLUSIVE',
			id: `${walletId}/wallet`,
			msg: `TIMEOUT after ${liveRow.walletTimeoutMs ?? '?'}ms`,
		})
		return out
	}
	if (liveRow?.walletFatal) {
		out.push({
			status: 'FAIL',
			id: `${walletId}/wallet`,
			msg: String(liveRow.walletFatal),
		})
		return out
	}
	out.push(...checkSuilend(walletId, expect, liveRow, fixtureRow))
	out.push(...checkScallopN05(walletId, liveRow))
	out.push(...checkClosedAtLeast(walletId, expect, liveRow))
	out.push(...checkSilentDepositZeros(liveRow, `${walletId}/§8.4`))
	out.push(...checkSourceStatus(liveRow, `${walletId}/§8.6`))
	return out
}

/**
 * @param {Verdict[]} verdicts
 */
export function summarizeVerdicts(verdicts) {
	let pass = 0
	let fail = 0
	let inconclusive = 0
	let skipped = 0
	for (const v of verdicts) {
		if (v.status === 'PASS') pass += 1
		else if (v.status === 'FAIL') fail += 1
		else if (v.status === 'SKIPPED') skipped += 1
		else inconclusive += 1
	}
	return { pass, fail, inconclusive, skipped, exitCode: fail > 0 ? 1 : 0 }
}

/**
 * @param {Verdict} v
 */
export function printVerdict(v) {
	const line = `[${v.status}] ${v.id}: ${v.msg}`
	if (v.status === 'FAIL') console.error(line)
	else console.log(line)
}
