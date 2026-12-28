import { build } from 'esbuild'
import { copyFileSync, cpSync, existsSync, mkdirSync, rmSync } from 'node:fs'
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

const resDir = join('src-tauri', 'resources')
rmSync(resDir, { recursive: true, force: true })
mkdirSync(join(resDir, 'dist'), { recursive: true })

await build({
  entryPoints: ['server.js'],
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  outfile: join(resDir, 'server.mjs'),
  external: ['@napi-rs/keyring'],
  banner: {
    js: "import { createRequire as __createRequire } from 'node:module'; import { fileURLToPath as __fileURLToPath } from 'node:url'; import { dirname as __dirnameFn } from 'node:path'; const require = __createRequire(import.meta.url); const __filename = __fileURLToPath(import.meta.url); const __dirname = __dirnameFn(__filename);",
  },
})

// Copy frontend assets and static HTML/CSS/SVG into resources root so server.mjs finds them directly.
for (const file of ['app.js', 'app.css', 'login.js', 'login.css']) {
  const src = join('dist', file)
  if (existsSync(src)) copyFileSync(src, join(resDir, 'dist', file))
}
for (const file of ['index.html', 'login.html', 'signed-out.html', 'style.css', 'icon.svg']) {
  if (existsSync(file)) copyFileSync(file, join(resDir, file))
}

// Bundle @napi-rs/keyring and its platform native bindings.
const napiSrc = join('node_modules', '@napi-rs')
if (existsSync(napiSrc)) {
  cpSync(napiSrc, join(resDir, 'node_modules', '@napi-rs'), { recursive: true })
}

const triple = targetTriple()
const ext = process.platform === 'win32' ? '.exe' : ''
const binDir = join('src-tauri', 'binaries')
mkdirSync(binDir, { recursive: true })
copyFileSync(process.execPath, join(binDir, `orbit-node-${triple}${ext}`))
console.log(`Sidecar ready: src-tauri/binaries/orbit-node-${triple}${ext}`)
