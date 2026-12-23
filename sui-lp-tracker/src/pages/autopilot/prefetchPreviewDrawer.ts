export const loadPreviewDrawer = () => import('./PreviewDrawer')

/** Called when an action menu opens, so the drawer is ready by the time an action is chosen. */
export function prefetchPreviewDrawer(): void {
	void loadPreviewDrawer().catch(() => {})
}
