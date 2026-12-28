import test from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { serve } from './web.js'
import { api } from './api.js'
test('指派、过期拒绝、手动解决与只读限制', async (t) => {
  for (const readonly of [true, false]) {
    const { server, key } = serve(null, false, readonly)
    t.after(() => server.close())
    await once(server, 'listening')
    const origin = 'http://127.0.0.1:' + server.address().port
    const send = async (action, args = {}) =>
      (
        await fetch(origin + '/api', {
          method: 'POST',
          headers: { origin, 'x-zbug': key },
          body: JSON.stringify({ action, ...args }),
        })
      ).json()
    await send('list')
    const id = '1086'
    const d = await send('bugOptions', { id, kind: 'assign' })
    if (readonly) {
      assert.ok(d.error)
      continue
    }
    const p = {
      id,
      kind: 'assign',
      status: 'active',
      assignedTo: '张扬',
      stamp: d.stamp,
    }
    assert.ok((await send('changeBug', { ...p, assignedTo: 'unknown' })).error)
    assert.equal((await send('changeBug', p)).owner, '张扬')
    assert.ok((await send('changeBug', p)).error)
    const options = await send('bugOptions', { id, kind: 'resolve' })
    const r = await send('changeBug', {
      ...p,
      kind: 'resolve',
      stamp: options.stamp,
      resolvedBuild: 'trunk',
    })
    assert.equal(r.status, 'resolved')
    assert.equal(r.owner, '张扬')
    assert.deepEqual(await send('tasks'), [])
  }
})
test('指派用表单，解决沿用 REST 接口', async () => {
  const calls = []
  const client = api(
    'http://example.invalid/api.php/v1',
    'mock',
    async (url, opts) => {
      calls.push({ url, ...opts })
      return Response.json({ result: 'success' })
    },
  )
  await client.changeBug('7', 'assign', { assignedTo: 'a', comment: '记录' })
  await client.changeBug('7', 'resolve', {
    assignedTo: 'b',
    resolution: 'fixed',
    resolvedBuild: 'trunk',
  })
  assert.equal(calls[0].body.get('assignedTo'), 'a')
  assert.match(calls[0].url, /f=assignTo&bugID=7/)
  assert.match(calls[1].url, /bugs\/7\/resolve/)
  assert.equal(JSON.parse(calls[1].body).resolution, 'fixed')
})
