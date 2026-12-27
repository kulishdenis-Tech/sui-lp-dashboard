import { useSyncExternalStore } from 'react'
import { getOkxSignRequest, openOkxWeb3, subscribeOkxSignRequest } from '@/wallet/okxSignRequest'

/** Shown while a transaction waits for approval in the OKX app. */
export function OkxSignPanel() {
	const request = useSyncExternalStore(subscribeOkxSignRequest, getOkxSignRequest, () => null)
	if (!request) return null
	return (
		<div
			role="dialog"
			aria-label="Confirm in the OKX app"
			className="fixed inset-x-3 bottom-[calc(1rem+env(safe-area-inset-bottom))] z-[90] rounded-2xl border border-sky-500/40 bg-[#0b1220] p-4 shadow-2xl md:inset-x-auto md:right-4 md:w-[400px]"
		>
			<p className="text-base font-semibold text-slate-100">Confirm in the OKX app</p>
			<p className="mt-1 text-sm text-slate-300">
				If OKX opened on the exchange, switch it to Web3 (the selector at the top of its home screen). The request shows
				up there.
			</p>
			<div className="mt-3 flex gap-2">
				<button
					type="button"
					className="h-11 flex-1 rounded-xl border border-slate-700 text-sm text-slate-300"
					onClick={request.cancel}
				>
					Cancel
				</button>
				<button
					type="button"
					className="h-11 flex-1 rounded-xl bg-sky-500 text-sm font-medium text-slate-950"
					onClick={openOkxWeb3}
				>
					Open OKX Web3
				</button>
			</div>
			<p className="mt-2 text-xs text-slate-500">
				Cancel only stops waiting here. To drop the transaction, reject it in OKX.
			</p>
		</div>
	)
}
