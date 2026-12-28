import { fileURLToPath } from 'node:url'
import { resolve } from 'node:path'
import elementPlus from 'unplugin-element-plus/esbuild'
import { build } from 'esbuild'
import { compile } from '@vue/compiler-dom'
import { readFile } from 'node:fs/promises'

export const buildOptions = {
  entryPoints: ['app.js', 'login.js'],
  bundle: true,
  outdir: 'dist',
  minify: true,
  define: {
    'process.env.NODE_ENV': '"production"',
    __VUE_OPTIONS_API__: 'true',
    __VUE_PROD_DEVTOOLS__: 'false',
    __VUE_PROD_HYDRATION_MISMATCH_DETAILS__: 'false',
  },
  plugins: [
    elementPlus(),
    {
      name: 'vue-templates',
      setup(builder) {
        // Skip the full installer while keeping named imports for the style plugin.
        builder.onResolve({ filter: /^element-plus$/ }, () => ({
          path: fileURLToPath(
            import.meta.resolve('element-plus/es/components/index.mjs'),
          ),
        }))
        builder.onLoad({ filter: /\.vue\.html$/ }, async ({ path }) => ({
          contents: compile(await readFile(path, 'utf8'), {
            mode: 'module',
            prefixIdentifiers: true,
          }).code,
        }))
      },
    },
  ],
}

const isMain =
  process.argv[1] &&
  resolve(fileURLToPath(import.meta.url)).toLowerCase() ===
    resolve(process.argv[1]).toLowerCase()

if (isMain) {
  await build(buildOptions)
}
