/**
 * Scroll position between screens. The router keeps the old one, so a position opened from the middle
 * of a long list started half-way down its page. A new screen starts at the top; coming back (from a
 * position, or with the browser's Back) returns to the place the screen was left at.
 */
import { useEffect, useLayoutEffect, useRef } from 'react'
import { useLocation, useNavigationType } from 'react-router-dom'
import { useAppStore } from '@/store/appStore'

const POSITION_PATH = '/lp/position/'
/** The list may be painted a moment later than the route. */
const RESTORE_TRIES = 30

export function useRouteScroll(): void {
	const { pathname } = useLocation()
	const back = useNavigationType() === 'POP'
	const tab = useAppStore((s) => s.activeTab)
	const view = pathname === '/home' ? `/home:${tab}` : pathname
	const prev = useRef(view)
	const lastY = useRef(0)
	const saved = useRef(new Map<string, number>())

	useEffect(() => {
		const onScroll = () => {
			lastY.current = window.scrollY
		}
		window.addEventListener('scroll', onScroll, { passive: true })
		return () => window.removeEventListener('scroll', onScroll)
	}, [])

	useLayoutEffect(() => {
		const from = prev.current
		if (from === view) return
		prev.current = view
		saved.current.set(from, lastY.current)
		const y = back || from.startsWith(POSITION_PATH) ? (saved.current.get(view) ?? 0) : 0
		window.scrollTo({ top: y })
		if (y === 0) return
		let id = 0
		let tries = 0
		const retry = () => {
			if (Math.abs(window.scrollY - y) < 2 || ++tries > RESTORE_TRIES) return
			window.scrollTo({ top: y })
			id = requestAnimationFrame(retry)
		}
		id = requestAnimationFrame(retry)
		return () => cancelAnimationFrame(id)
		// eslint-disable-next-line react-hooks/exhaustive-deps -- runs once per screen change
	}, [view])
}
