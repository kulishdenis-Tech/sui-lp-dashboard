/**
 * The build → simulate → sign drawer (transaction policies, wallet signing) is only needed once an action
 * is chosen. Menus call `prefetchPreviewDrawer` when they open, so it is ready by the time it is used.
 */
import { lazy, Suspense, type ComponentProps } from 'react'
import { loadPreviewDrawer } from './prefetchPreviewDrawer'
import type { PreviewDrawer as Drawer } from './PreviewDrawer'

const Lazy = lazy(() => loadPreviewDrawer().then((m) => ({ default: m.PreviewDrawer })))

export function PreviewDrawer(props: ComponentProps<typeof Drawer>) {
	return (
		<Suspense
			fallback={
				<div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/50 text-sm text-slate-300" role="status">
					Preparing preview…
				</div>
			}
		>
			<Lazy {...props} />
		</Suspense>
	)
}
