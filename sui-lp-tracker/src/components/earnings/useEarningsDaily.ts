import { useEffect, useState } from 'react'

export type EarningsDailyRow = {
	day: string
	total: number
	lpFees: number
	lpRewards: number
	vault: number
	lending: number
	capital: number
}

type State = { rows: EarningsDailyRow[]; loading: boolean; error: string | null }

/** Daily income series from the server (`/api/earnings-daily`). Refetched every 10 min while mounted. */
export function useEarningsDaily(walletAddr: string | null | undefined): State {
	const [state, setState] = useState<State>({ rows: [], loading: true, error: null })
	useEffect(() => {
		let cancelled = false
		const load = async () => {
			try {
				const w = walletAddr ? `?wallet=${encodeURIComponent(walletAddr.toLowerCase())}` : ''
				const r = await fetch(`/api/earnings-daily${w}`)
				if (!r.ok) throw new Error(`HTTP ${r.status}`)
				const j = (await r.json()) as { rows?: EarningsDailyRow[] }
				if (!cancelled) setState({ rows: Array.isArray(j.rows) ? j.rows : [], loading: false, error: null })
			} catch (e) {
				if (!cancelled) setState((s) => ({ ...s, loading: false, error: e instanceof Error ? e.message : 'failed' }))
			}
		}
		void load()
		const id = window.setInterval(load, 10 * 60_000)
		return () => {
			cancelled = true
			window.clearInterval(id)
		}
	}, [walletAddr])
	return state
}
