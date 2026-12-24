/**
 * `process.env` for code shared by the browser and the server. The dev server leaves `process` undefined
 * in the browser (a production build replaces `process.env` with `{}`), so a bare read throws there.
 */
export const nodeEnv: Record<string, string | undefined> =
	typeof process !== 'undefined' && process.env ? process.env : {}
