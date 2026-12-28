import { demoClient } from './test-client.js'
import test from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { serve } from './web.js'

test('网页访问限制、严重等级与任务互斥', async (t) => {
  const { server, key } = serve(null, false)
  t.after(() => server.close())
  await once(server, 'listening')
  const origin = 'http://127.0.0.1:' + server.address().port
  const send = (action, params = {}, source = origin, secret = key) =>
    fetch(origin + '/api', {
      method: 'POST',
      headers: { origin: source, 'x-zbug': secret },
      body: JSON.stringify({ action, ...params }),
    })
  assert.equal((await send('list', {}, 'https://example.invalid')).status, 403)
  assert.equal((await send('list', {}, origin, 'invalid')).status, 403)
  assert.equal(
    (await send('list', { padding: 'x'.repeat(17 * 1024 * 1024) })).status,
    413,
  )
  const { bugs } = await (await send('list')).json()
  assert.equal(bugs[0].severity, '2')
  assert.equal(bugs[0].pri, '1')
  const id = bugs[0].id
  const { stamp } = await (await send('detail', { id })).json()
  assert.equal(
    (
      await send('start', {
        id,
        stamp,
        context: { images: ['https://example.invalid/x.png'] },
      })
    ).status,
    400,
  )
  const context = {
    note: '中文链接 https://example.invalid/'.repeat(300).slice(0, 7700),
    images: [
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=',
    ],
  }
  const task = await (await send('start', { id, stamp, context })).json()
  assert.equal(task.hasNote, true)
  assert.equal(task.imageCount, 1)
  assert.ok(!JSON.stringify(task).includes('example.invalid'))
  assert.equal(task.phase, 'running')
  assert.equal((await send('start', { id, stamp })).status, 400)
  assert.equal((await send('approve', { uid: task.uid })).status, 400)
})

test('只读退出同步失效，旧链接和正在返回的列表均不能继续使用', async (t) => {
  let current = true,
    clears = 0,
    finish,
    markStarted
  const started = new Promise((resolve) => (markStarted = resolve))
  const auth = {
    me: 'test',
    current: () => current,
    logout: () => {
      clears++
      current = false
    },
    client: {
      catalog: async () => ({ projects: new Map(), products: new Map() }),
      list: () =>
        new Promise((resolve) => {
          finish = resolve
          markStarted()
        }),
    },
  }
  async function open() {
    const { server, key } = serve(auth, false, true)
    t.after(() => server.close())
    await once(server, 'listening')
    const origin = 'http://127.0.0.1:' + server.address().port
    return (action, secret = key) =>
      fetch(origin + '/api', {
        method: 'POST',
        headers: { origin, 'x-zbug': secret },
        body: JSON.stringify({ action }),
      })
  }
  const send = await open(),
    other = await open()
  assert.equal((await send('logout', 'wrong')).status, 403)
  assert.equal(clears, 0)
  const pending = send('list')
  await started
  assert.equal((await send('logout')).status, 200)
  finish([{ id: 7, title: 'private' }])
  const result = await pending
  assert.equal(result.status, 401)
  assert.doesNotMatch(await result.text(), /private/)
  for (const action of [
    'list',
    'detail',
    'tasks',
    'progress',
    'start',
    'logout',
  ]) {
    assert.equal((await send(action)).status, 401)
  }
  assert.equal((await other('tasks')).status, 401)
  assert.equal(clears, 1)
})

test('详情重新激活后同步更新已解决缓存', async (t) => {
  const b = {
    id: 7,
    project: 1,
    product: 2,
    status: 'resolved',
    assignedTo: 'me',
  }
  const client = {
    catalog: async () => ({
      projects: new Map([['1', 'p']]),
      products: new Map(),
    }),
    list: async () => [
      { ...b, status: 'resolved', project: '1', product: '2' },
    ],
    detail: async () => b,
  }
  const { server, key } = serve({ client, me: 'me' }, false, true)
  t.after(() => server.close())
  await once(server, 'listening')
  const origin = 'http://127.0.0.1:' + server.address().port
  const send = async (action, force = false) =>
    (
      await fetch(origin + '/api', {
        method: 'POST',
        headers: { origin, 'x-zbug': key },
        body: JSON.stringify({ action, id: '7', force }),
      })
    ).json()
  assert.equal((await send('list')).bugs[0].status, 'resolved')
  b.status = 'active'
  assert.equal((await send('detail')).row.status, 'active')
  assert.equal((await send('list')).bugs[0].status, 'active')
  assert.equal((await send('list', true)).bugs[0].status, 'active')
  b.status = 'closed'
  assert.equal((await send('list', true)).bugs.length, 0)
})

test('待补充、待验证和失败均可继续，补充必填', async (t) => {
  const send = await demoClient(t)
  await send('list')
  for (const [id, phase] of [
    ['1085', 'needs_info'],
    ['1083', 'needs_verification'],
    ['1081', 'failed'],
  ]) {
    const { stamp } = await send('detail', { id })
    const { uid } = await send('start', { id, stamp })
    await new Promise((resolve) => setTimeout(resolve, 1150))
    assert.equal((await send('task', { uid })).phase, phase)
    if (phase === 'needs_info')
      assert.match((await send('retry', { uid })).error, /补充/)
    const second = await send('retry', { uid, context: { note: '补充测试' } })
    assert.equal(second.attempt, 2)
    await new Promise((resolve) => setTimeout(resolve, 2400))
    assert.equal((await send('task', { uid: second.uid })).phase, 'review')
    assert.equal((await send('cancel', { uid: second.uid })).phase, 'canceled')
  }
})

test('待验证可直接提交一次，不回写禅道', async (t) => {
  const send = await demoClient(t)
  await send('list')
  const id = '1083'
  const { stamp } = await send('detail', { id })
  const { uid } = await send('start', { id, stamp })
  assert.ok((await send('commitLocal', { uid })).error)
  await new Promise((resolve) => setTimeout(resolve, 1150))
  assert.ok((await send('task', { uid })).diff)
  assert.equal((await send('commitLocal', { uid })).phase, 'committed')
  assert.equal((await send('detail', { id })).status, 'active')
  assert.ok((await send('commitLocal', { uid })).error)
})

test('选择仓库后，修改默认项目不会改变重试的仓库', async (t) => {
  const send = await demoClient(t)
  await send('list')
  const id = '1083'
  const { stamp } = await send('detail', { id })
  assert.ok((await send('start', { id, stamp, repoId: 'unregistered' })).error)
  assert.ok(
    (await send('start', { id, stamp, repoId: 'service', branch: 'main' }))
      .error,
  )
  const task = await send('start', {
    id,
    stamp,
    repoId: 'service',
    branch: 'develop',
  })
  assert.equal(task.repo, 'demo-service')
  assert.equal((await send('repos')).recent['project:2'], 'service')
  await send('defaultRepo', { repoId: 'shop' })
  await new Promise((resolve) => setTimeout(resolve, 1200))
  const second = await send('retry', { uid: task.uid, repoId: 'shop' })
  assert.equal(second.repo, 'demo-service')
  assert.equal(second.branch, 'develop')
})
