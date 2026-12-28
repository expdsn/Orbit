import Fastify from 'fastify'
import { z } from 'zod'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { check } from './api.js'
import { session } from './session.js'
import { loadOrigin } from './platform.js'
const folder = import.meta.dirname
const files = new Map([
  ['/login.js', ['dist/login.js', 'text/javascript']],
  ['/icon.svg', ['icon.svg', 'image/svg+xml']],
  ['/', ['index.html', 'text/html']],
  ['/app.js', ['dist/app.js', 'text/javascript']],
  ['/login.css', ['dist/login.css', 'text/css']],
  ['/app.css', ['dist/app.css', 'text/css']],
  ['/style.css', ['style.css', 'text/css']],
  ['/signed-out', ['signed-out.html', 'text/html']],
])
export function serve(auth, readOnly = false, authenticate) {
  let origin,
    key = randomUUID(),
    current = authenticate && !auth ? null : session(auth, readOnly),
    loggingIn = false
  function reset() {
    current?.invalidate()
    current = null
    key = randomUUID()
    return key
  }
  const bodyLimit = 17 * 1024 * 1024
  const app = Fastify({ bodyLimit, requestTimeout: 30000 })
  const server = app.server
  const credentials = z.object({
    origin: z.string().max(256).optional(),
    account: z.string().max(256),
    secret: z
      .string()
      .min(1)
      .max(8192)
      .regex(/^[^\r\n\0]+$/),
  })
  const envelope = z.looseObject({ action: z.string().min(1).max(50) })
  app.removeContentTypeParser('text/plain')
  app.addContentTypeParser(
    'text/plain',
    { parseAs: 'string' },
    app.getDefaultJsonParser('error', 'error'),
  )
  app.addHook('onRequest', async (req, res) => {
    res.headers({
      'Cache-Control': 'no-store',
      'Content-Security-Policy':
        "default-src 'self'; img-src 'self' data:; frame-ancestors 'none'; object-src 'none'; base-uri 'none'",
      'Referrer-Policy': 'no-referrer',
      'X-Content-Type-Options': 'nosniff',
    })
    if (
      'http://' + req.headers.host !== origin ||
      (req.method === 'POST' &&
        (req.headers.origin !== origin || req.headers['x-zbug'] !== key))
    )
      return res.code(403).send()
    const size = Number(req.headers['content-length'])
    if (req.method === 'POST' && size > (current ? bodyLimit : 16384)) {
      // Consume bounded uploads before replying to avoid a Windows socket reset.
      if (size <= bodyLimit * 2)
        for await (const _chunk of req.raw) {
          /* discard */
        }
      return res
        .code(413)
        .send({ error: current ? '请求体过大' : '登录信息过长' })
    }
  })
  app.setErrorHandler((err, _req, res) => {
    return res
      .code(err.statusCode === 413 ? 413 : 400)
      .send({ error: err.statusCode === 413 ? '请求体过大' : '请求格式无效' })
  })
  for (const [path, asset] of files)
    app.get(path, async (_req, res) => {
      const file =
        !current && path === '/' ? ['login.html', 'text/html'] : asset
      return res
        .type(file[1] + '; charset=utf-8')
        .send(readFileSync(join(folder, file[0])))
    })
  app.post('/api', async (req, res) => {
    if (req.headers['x-zbug'] !== key) return res.code(403).send()
    const state = current
    const expired = () => {
      const loginKey =
        authenticate && state && state === current ? reset() : undefined
      return res.code(401).send({ error: '已退出登录', loginKey })
    }
    try {
      if (state && !state.valid()) return expired()
      const parsed = envelope.safeParse(req.body)
      check(parsed.success, '请求格式无效')
      const input = parsed.data
      if (!state) {
        if (input.action === 'config') return res.send({ origin: loadOrigin() })
        if (input.action !== 'login') return expired()
        check(!loggingIn, '正在登录，请稍候')
        check(
          Buffer.byteLength(JSON.stringify(input)) <= 16384 &&
            credentials.safeParse(input).success,
          '请填写有效登录信息',
        )
        loggingIn = true
        try {
          const user = await authenticate({
            origin: input.origin,
            account: input.account,
            secret: input.secret,
          })
          check(user?.me, '未登录')
          current = session(user, readOnly)
          key = randomUUID()
          return res.send({ key })
        } catch (e) {
          if (e?.message?.startsWith('禅道地址')) throw e
          throw Error(
            '登录失败，请检查禅道地址、账号、密码或 Token，并确认网络可达。',
          )
        } finally {
          loggingIn = false
        }
      }
      if (input.action === 'logout') {
        state.auth?.logout?.()
        if (authenticate) return res.send({ ok: true, loginKey: reset() })
        state.invalidate()
        return res.send({ ok: true })
      }
      const result = await state.handle(input)
      if (!state.valid()) return expired()
      return res.send(result)
    } catch (e) {
      if (authenticate && state && e.code === 'ZENTAO_UNAUTHORIZED')
        return expired()
      if (state && !state.valid()) return expired()
      return res.code(400).send({ error: e.message })
    }
  })
  app.listen({ port: 0, host: '127.0.0.1' }, (err) => {
    if (err) throw err
    origin = 'http://127.0.0.1:' + server.address().port
    const url = origin + '/#' + key
    process.stdout.write(JSON.stringify({ type: 'ready', url }) + '\n')
  })
  return { server, key }
}
