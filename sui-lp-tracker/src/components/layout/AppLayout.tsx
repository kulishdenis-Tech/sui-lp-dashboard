import { Outlet } from 'react-router-dom'
import { Header } from '@/components/layout/Header'
import { MobileBottomNav } from '@/components/layout/MobileBottomNav'
import { useWalletAuth } from '@/hooks/useWalletAuth'
import { PortfolioDataLoader } from '@/components/PortfolioDataLoader'
import { ToastHost } from '@/components/ui/ToastHost'
import { OkxSignPanel } from '@/components/ui/OkxSignPanel'
import { PriceSpikeWatcher } from '@/components/PriceSpikeWatcher'
import { AppVisitLogger } from '@/components/AppVisitLogger'
import { useRouteScroll } from '@/hooks/useRouteScroll'
import { usePortfolioSnapshotWriter } from '@/hooks/usePortfolioSnapshotWriter'

function PortfolioSnapshotWriterHost() {
	usePortfolioSnapshotWriter()
	return null
}

export function AppLayout() {
	const { isConnected } = useWalletAuth()
	useRouteScroll()
	return (
		<div
			className={`min-h-screen bg-app-bg ${
				isConnected ? 'pb-[calc(3.5rem+env(safe-area-inset-bottom))] md:pb-0' : ''
			}`}
		>
			<Header />
			<PortfolioDataLoader />
			<PortfolioSnapshotWriterHost />
			<PriceSpikeWatcher />
			<AppVisitLogger />
			<ToastHost />
			<OkxSignPanel />
			<Outlet />
			{isConnected ? <MobileBottomNav /> : null}
		</div>
	)
}
