import fs from 'node:fs'
import path from 'node:path'
import zlib from 'node:zlib'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const assets = path.join(root, 'dist', 'assets')
const html = fs.readFileSync(path.join(root, 'dist', 'index.html'), 'utf8')

const preloads = [...html.matchAll(/href="(\/assets\/[^"]+\.js)"/g)].map((m) => m[1].replace('/assets/', ''))
const entry = [...html.matchAll(/src="(\/assets\/[^"]+\.js)"/g)].map((m) => m[1].replace('/assets/', ''))

function sizeOf(name) {
	const buf = fs.readFileSync(path.join(assets, name))
	return { raw: buf.length, gz: zlib.gzipSync(buf, { level: 9 }).length }
}

const startSet = new Set([...entry, ...preloads])
let raw = 0
let gz = 0
console.log('=== entry + modulepreload (parse-before-route) ===')
for (const f of [...startSet].sort()) {
	const s = sizeOf(f)
	raw += s.raw
	gz += s.gz
	console.log(`${(s.raw / 1e6).toFixed(3)}MB raw  ${(s.gz / 1e6).toFixed(3)}MB gz  ${f}`)
}
console.log(`TOTAL start  ${(raw / 1e6).toFixed(3)}MB raw  ${(gz / 1e6).toFixed(3)}MB gz`)

const app = fs.readdirSync(assets).find((f) => f.startsWith('appStore-') && f.endsWith('.js'))
const s = fs.readFileSync(path.join(assets, app), 'utf8')
const staticImports = [...s.matchAll(/from\s*["'](\.\/[^"']+)["']/g)].map((m) => m[1])
const dynImports = [...s.matchAll(/import\(["'](\.\/[^"']+)["']\)/g)].map((m) => m[1])
console.log('\n=== appStore chunk imports ===')
console.log('static', [...new Set(staticImports)])
console.log('dynamic', [...new Set(dynImports)])

const lib = fs.readdirSync(assets).find((f) => f.startsWith('lib-') && f.endsWith('.js'))
const libS = fs.readFileSync(path.join(assets, lib), 'utf8')
const markers = [
	'WebSocket',
	'graphql',
	'protobuf',
	'@connectrpc',
	'Buffer',
	'createClient',
	'Transaction',
	'ed25519',
	'secp256k1',
]
console.log('\n=== lib markers ===', lib)
for (const m of markers) {
	const n = libS.split(m).length - 1
	if (n) console.log(m, n)
}
