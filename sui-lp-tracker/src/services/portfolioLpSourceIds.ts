/** Light registry ids — no protocol SDK imports (use from appStore / UI). */
export const PORTFOLIO_LP_SOURCE_IDS = [
	'momentum',
	'bluefin',
	'cetus-clmm',
	'cetus-dlmm',
	'cetus-vaults',
	'haedal-vaults',
	'haedal-lending-vaults',
	'current-multiply',
	'current-earn',
	'turbos',
	'aftermath',
	'unsupported',
] as const

export type PortfolioLpSourceId = (typeof PORTFOLIO_LP_SOURCE_IDS)[number]
