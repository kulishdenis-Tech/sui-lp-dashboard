import NumberFlow from '@number-flow/react'

/**
 * Animated USD amount (digits roll when the value changes). Same rounding as
 * `formatUSDAdaptive`: ≥ $1,000 without cents, smaller with cents.
 * Honors the user's reduced-motion setting (NumberFlow default).
 */
export function MoneyFlow({ value }: { value: number }) {
	const big = Math.abs(value) >= 1_000
	return (
		<NumberFlow
			value={value}
			locales="en-US"
			format={{
				style: 'currency',
				currency: 'USD',
				minimumFractionDigits: big ? 0 : 2,
				maximumFractionDigits: big ? 0 : 2,
			}}
		/>
	)
}
