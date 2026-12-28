import { context } from 'esbuild'
import { spawn } from 'node:child_process'
import { buildOptions } from './build.js'

const ctx = await context({
  ...buildOptions,
  minify: false,
  plugins: [
    ...buildOptions.plugins,
    {
      name: 'rebuild-log',
      setup(build) {
        build.onEnd((result) => {
          if (result.errors.length) {
            console.error('[ui] 构建失败:', result.errors.length, '个错误')
          } else {
            console.log('[ui] 前端已重新构建，刷新浏览器即可生效')
          }
        })
      },
    },
  ],
})

await ctx.watch()

const server = spawn(
  process.execPath,
  ['--watch', 'server.js', ...process.argv.slice(2)],
  { stdio: 'inherit' },
)

const stop = async () => {
  server.kill()
  await ctx.dispose()
  process.exit(0)
}

process.on('SIGINT', stop)
process.on('SIGTERM', stop)
server.on('exit', async (code) => {
  await ctx.dispose()
  process.exit(code ?? 0)
})
