import { build } from 'esbuild'
import { copyFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'

function targetTriple() {
  if (process.env.TAURI_TARGET_TRIPLE) return process.env.TAURI_TARGET_TRIPLE
  const map = {
    'win32-x64': 'x86_64-pc-windows-msvc',
    'win32-arm64': 'aarch64-pc-windows-msvc',
    'darwin-arm64': 'aarch64-apple-darwin',
    'darwin-x64': 'x86_64-apple-darwin',
    'linux-x64': 'x86_64-unknown-linux-gnu',
  }
  const triple = map[`${process.platform}-${process.arch}`]
  if (!triple) {
    throw new Error(`Unsupported platform: ${process.platform}-${process.arch}`)
  }
  return triple
}

await build({
  entryPoints: ['server.js'],
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  outfile: 'dist/server.mjs',
  external: ['@napi-rs/keyring'],
  banner: {
    js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);",
  },
})

const triple = targetTriple()
const ext = process.platform === 'win32' ? '.exe' : ''
const binDir = join('src-tauri', 'binaries')
mkdirSync(binDir, { recursive: true })
copyFileSync(process.execPath, join(binDir, `orbit-node-${triple}${ext}`))
console.log(`Sidecar ready: src-tauri/binaries/orbit-node-${triple}${ext}`)
