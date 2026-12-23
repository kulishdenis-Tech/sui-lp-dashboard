import type { Plugin } from 'vite'

/**
 * Routes are lazy, so a first visit used to run: HTML → entry → (parse, mount) → route code. With the home
 * server 170 ms away every step is a visible pause. This plugin writes a small table "route → its files" into
 * the HTML, and an inline script asks for the right ones together with the entry.
 *
 * The table comes from the finished bundle; a route missing in it only loses the head start.
 */
interface RouteEntry {
	/** Prefix of `location.pathname`; `/` matches exactly. */
	path: string
	modules: string[]
}

const DESKTOP: RouteEntry[] = [
	{ path: '/', modules: ['/src/pages/overviewLab/OverviewLabPage.tsx', '/src/components/portfolioHistory/PortfolioChart.tsx'] },
	{ path: '/home', modules: ['/src/components/MainContent.tsx'] },
	{ path: '/lp/position/', modules: ['/src/pages/PositionDetailPage.tsx'] },
	{ path: '/lp/build', modules: ['/src/pages/autopilot/BuildPage.tsx'] },
	{ path: '/lp/markets', modules: ['/src/pages/autopilot/MarketsRoutePage.tsx'] },
	{ path: '/activity', modules: ['/src/pages/activity/ActivityPage.tsx'] },
]
const PLACE = '<!--route-preload-->'
const DESKTOP_SHELL = '/src/components/layout/AppLayout.tsx'
const MOBILE_SHELL = '/src/mobile/MobileApp.tsx'

interface ChunkLike {
	type: string
	fileName: string
	facadeModuleId?: string | null
	isEntry?: boolean
	imports?: string[]
	viteMetadata?: { importedCss: Set<string> }
}

/** Files a chunk needs, without those the page already asks for (`skip`). */
export function chunkFiles(bundle: Record<string, ChunkLike>, start: string, skip: ReadonlySet<string>): string[] {
	const out = new Set<string>()
	const walk = (file: string) => {
		if (skip.has(file) || out.has(file)) return
		const chunk = bundle[file]
		if (!chunk || chunk.type !== 'chunk') return
		out.add(file)
		for (const css of chunk.viteMetadata?.importedCss ?? []) if (!skip.has(css)) out.add(css)
		for (const dep of chunk.imports ?? []) walk(dep)
	}
	walk(start)
	return [...out]
}

export function routePreloadPlugin(): Plugin {
	return {
		name: 'route-preload',
		apply: 'build',
		transformIndexHtml: {
			order: 'post',
			handler(html, ctx) {
				const bundle = ctx.bundle as Record<string, ChunkLike> | undefined
				if (!bundle) return
				const chunks = Object.values(bundle).filter((c) => c.type === 'chunk')
				const entry = chunks.find((c) => c.isEntry)
				if (!entry) return
				const loaded = new Set(chunkFiles(bundle, entry.fileName, new Set()))
				const filesOf = (modules: string[]): string[] => [
					...new Set(
						modules.flatMap((m) => {
							const chunk = chunks.find((c) => c.facadeModuleId?.replaceAll('\\', '/').endsWith(m))
							return chunk ? chunkFiles(bundle, chunk.fileName, loaded) : []
						}),
					),
				]
				const names: string[] = []
				const index = (file: string) => {
					const at = names.indexOf(file)
					return at >= 0 ? at : names.push(file) - 1
				}
				const table = {
					m: filesOf([MOBILE_SHELL]).map(index),
					d: DESKTOP.map((r) => [r.path, filesOf([DESKTOP_SHELL, ...r.modules]).map(index)] as const),
				}
				const code = `(function(f,t){try{
var u=null;try{u=new URLSearchParams(location.search).get('ui')||localStorage.getItem('sui-lp-ui-mode')}catch(_){}
var mobile=u==='mobile'||(u!=='desktop'&&matchMedia('(max-width: 767px)').matches),p=location.pathname,l=mobile?t.m:null;
if(!l)t.d.forEach(function(r){if(r[0]==='/'?p==='/':p.indexOf(r[0])===0)l=r[1]});
(l||[]).forEach(function(i){var e=document.createElement('link'),s=/\\.css$/.test(f[i]);
e.rel=s?'preload':'modulepreload';if(s)e.as='style';e.crossOrigin='';e.href='/'+f[i];document.head.appendChild(e)})
}catch(_){}})(${JSON.stringify(names)},${JSON.stringify(table)})`
				// Before the stylesheet: an inline script after it would wait until the CSS has loaded.
				if (!html.includes(PLACE)) throw new Error(`route-preload: index.html has no ${PLACE}`)
				return html.replace(PLACE, () => `<script>${code}</script>`)
			},
		},
	}
}
