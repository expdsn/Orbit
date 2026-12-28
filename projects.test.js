import test from 'node:test'
import assert from 'node:assert/strict'
import { api, ownership, snapshot } from './api.js'

test('项目翻页，合并产品和项目的重复编号，保留仅项目 Bug', async () => {
  const client = api('', 'test', async (path) => {
    const u = new URL(path, 'https://test.invalid')
    const page = Number(u.searchParams.get('page'))
    if (u.pathname === '/projects')
      return Response.json({
        total: 2,
        projects: [{ id: page, name: '项目' + page }],
      })
    if (u.pathname === '/products')
      return Response.json({ total: 1, products: [{ id: 1, name: '产品' }] })
    if (u.pathname === '/projects/1/bugs')
      return Response.json({ total: 2, bugs: [{ id: page, product: 0 }] })
    if (u.pathname === '/projects/2/bugs')
      return Response.json({ total: 1, bugs: [{ id: 3, product: 99 }] })
    if (u.pathname === '/products/1/bugs')
      return Response.json({ total: 2, bugs: [{ id: 2 }, { id: 4 }] })
    throw Error('unexpected')
  })
  const { projects, products } = await client.catalog()
  const rows = await client.list(products.keys(), projects.keys())
  assert.deepEqual(
    rows.map((b) => [b.id, b.project, b.product]),
    [
      [4, '', '1'],
      [3, '2', '99'],
      [2, '1', '1'],
      [1, '1', ''],
    ],
  )
})

test('项目可见而产品不可见时允许回写，项目变更后拒绝', async () => {
  const b = { id: 123, project: { id: 9 }, product: 61, status: 'active' }
  let writes = 0
  const client = api('', 'test', async (_path, opts) => {
    if (opts.method === 'POST') {
      writes++
      Object.assign(b, JSON.parse(opts.body), { status: 'resolved' })
    }
    return Response.json(b)
  })
  const catalog = { projects: new Map([['9', '项目']]), products: new Map() }
  const current = await client.detail('123', catalog)
  const job = {
    id: '123',
    ...ownership(current),
    me: 'me',
    stamp: snapshot(current),
    sha: 'abc',
    build: 'trunk',
  }
  b.project = 10
  await assert.rejects(client.detail('123', catalog), /不匹配/)
  await assert.rejects(client.resolve(job), /不匹配/)
  assert.equal(writes, 0)
  b.project = 9
  await client.resolve(job)
  assert.equal(writes, 1)
  assert.equal(b.assignedTo, 'me')
})

test('已关闭整页不影响后续页，保留已解决及其他未关闭状态', async () => {
  const statuses = [
    'closed',
    'closed',
    'resolved',
    'active',
    'confirmed',
    'delay',
    'postponed',
  ]
  const client = api('', 'mock', async (path) => {
    const params = new URL(path, 'https://example.invalid').searchParams
    assert.equal(params.get('browseType'), 'unclosed')
    const from = (Number(params.get('page')) - 1) * 2
    const bugs = statuses
      .slice(from, from + 2)
      .map((status, i) => ({ id: from + i + 1, status }))
    return Response.json({ total: statuses.length, limit: 2, bugs })
  })
  const result = await client.list([], ['1'])
  assert.deepEqual(
    result.map((b) => b.id),
    [7, 6, 5, 4, 3],
  )
})

test('项目和产品状态冲突时查详情，重新激活的单不被旧状态覆盖', async () => {
  for (const status of ['closed', 'resolved']) {
    const client = api('', 'mock', async (path) => {
      const b = { id: 42, project: 1, product: 2 }
      if (path === '/bugs/42')
        return Response.json({ ...b, status: 'active', assignedTo: 'myself' })
      const state = path.startsWith('/products') ? status : 'active'
      return Response.json({ total: 1, bugs: [{ ...b, status: state }] })
    })
    const list = await client.list(['2'], ['1'])
    assert.equal(list.length, 1)
    assert.equal(list[0].status, 'active')
    assert.equal(list[0].assignedTo, 'myself')
  }
})

test('重新激活的已确认 Bug 在列表与详情里都计为激活，已解决和已关闭不受影响', async () => {
  const active = {
    id: 7432,
    project: 6,
    product: 4,
    confirmed: 1,
    activatedCount: 2,
    assignedTo: 'me',
    severity: 2,
  }
  const client = api('', 'mock', async (path) => {
    if (path === '/bugs/7432')
      return Response.json({ ...active, status: 'active' })
    return Response.json({
      total: 3,
      bugs: [
        { ...active, status: 'confirmed' },
        { ...active, id: 7431, status: 'resolved' },
        { ...active, id: 7430, status: 'closed' },
      ],
    })
  })
  const list = await client.list([], ['6'])
  const detail = await client.detail('7432', {
    projects: new Map([['6', 'project']]),
    products: new Map(),
  })
  assert.equal(list.length, 2)
  assert.equal(list[0].status, detail.status)
  assert.equal(list[0].status, 'active')
  assert.equal(list[0].activatedCount, 2)
  assert.equal(list[0].confirmed, 1)
  assert.equal(list[1].status, 'resolved')
})
