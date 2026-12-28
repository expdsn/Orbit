import { demoClient } from './test-client.js'
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { history } from './history.js'
test('重启恢复历史，隔离账号和代码差异，不自动重跑', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'zbug-history-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const store = history(dir, 'a')
  store.save({ uid: 'ab', id: '7', phase: 'queued', time: 1 })
  store.save({
    uid: 'cd',
    id: '7',
    phase: 'done',
    report: 'ok',
    diff: 'private',
    time: 2,
  })
  assert.equal(history(dir, 'b').records.length, 0)
  const records = history(dir, 'a').records
  assert.equal(records[0].report, 'ok')
  assert.equal(records[0].diff, undefined)
  assert.equal(records[1].phase, 'interrupted')
})
test('队列按顺序执行，支持移除、去重、审查和暂停', async (t) => {
  const send = await demoClient(t)
  await send('list')
  const targets = [{ repoId: 'shop', branch: 'main' }]
  const enqueue = (ids) => send('enqueue', { ids, targets })
  assert.ok((await enqueue(['1086', '1084'])).error)
  assert.equal((await enqueue(['1086', '1083', '1085', '1081'])).count, 4)
  assert.ok((await enqueue(['1083'])).error)
  const [a, b, c, d] = await send('tasks')
  assert.equal(a.phase, 'running')
  assert.equal(b.position, 1)
  await send('dequeue', d)
  await new Promise((r) => setTimeout(r, 2350))
  assert.equal((await send('task', a)).phase, 'review')
  assert.equal((await send('task', b)).phase, 'queued')
  await send('approve', a)
  await new Promise((r) => setTimeout(r, 1150))
  assert.equal((await send('tasks')).find((x) => x.uid === c.uid).paused, true)
  await send('resumeQueue')
  assert.equal((await send('task', c)).phase, 'running')
  assert.equal((await send('task', d)).phase, 'removed')
})
