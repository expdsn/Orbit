import test from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { serve } from './web.js'
test('网页登录、隔离凭据、注销、换账号和只读模式', async (t) => {
  let cleared = false,
    receivedOrigin = ''
  const { server, key } = serve(
    null,
    true,
    async ({ origin, account, secret }) => {
      receivedOrigin = origin || ''
      if (secret !== 'correct') throw Error(secret)
      return {
        me: account || 'token-user',
        origin: origin || 'http://172.18.120.92:8888',
        token: 'private-token',
        logout() {
          cleared = true
        },
        client: {
          catalog: async () => ({ projects: new Map(), products: new Map() }),
          list: async () => [],
        },
      }
    },
  )
  t.after(() => server.close())
  await once(server, 'listening')
  const origin = 'http://127.0.0.1:' + server.address().port
  const send = (k, action, args = {}) =>
    fetch(origin + '/api', {
      method: 'POST',
      headers: { origin, 'x-zbug': k },
      body: JSON.stringify({ action, ...args }),
    })
  assert.match(await (await fetch(origin)).text(), /登录禅道/)
  const cfg = await (await send(key, 'config')).json()
  assert.match(cfg.origin, /^https?:\/\//)
  assert.equal((await send(key, 'list')).status, 401)
  const bad = await send(key, 'login', {
    account: 'test',
    secret: 'hidden-secret',
  })
  assert.equal(bad.status, 400)
  assert.doesNotMatch(await bad.text(), /hidden-secret/)
  const logged = await (
    await send(key, 'login', {
      origin: 'https://zentao.custom.local',
      account: 'test',
      secret: 'correct',
    })
  ).json()
  assert.equal(receivedOrigin, 'https://zentao.custom.local')
  assert.deepEqual(Object.keys(logged), ['key'])
  assert.equal((await send(key, 'list')).status, 403)
  const listed = await (await send(logged.key, 'list')).json()
  assert.equal(listed.me, 'test')
  assert.equal(listed.origin, 'https://zentao.custom.local')
  assert.equal((await send(logged.key, 'start')).status, 400)
  const { loginKey } = await (await send(logged.key, 'logout')).json()
  assert.ok(cleared)
  assert.equal((await send(logged.key, 'list')).status, 403)
  const second = await (
    await send(loginKey, 'login', { account: '', secret: 'correct' })
  ).json()
  assert.equal((await (await send(second.key, 'list')).json()).me, 'token-user')
})
