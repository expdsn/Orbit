import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import {
  mkdtempSync,
  mkdirSync,
  rmSync,
  realpathSync,
  existsSync,
} from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { repositories } from './repositories.js'
test('多仓库配置，子目录去重，默认项和最近项目重启后保留', (t) => {
  const cwd = mkdtempSync(join(tmpdir(), 'zbug-project-'))
  t.after(() => rmSync(cwd, { recursive: true, force: true }))
  const file = join(cwd, 'config', 'state.json')
  const open = () => repositories({ cwd, file })
  const first = open()
  assert.equal(first.list().items.length, 0)
  assert.throws(() => first.change('addRepo', { path: cwd }), /Git/)
  const a = join(cwd, '甲 frontend'),
    b = join(cwd, 'backend')
  for (const dir of [a, b])
    execFileSync('git', ['init', '-q', '-b', 'main', dir])
  const sub = join(a, 'src')
  mkdirSync(sub)
  const id = first.change('addRepo', { path: sub, name: '前端' }).selected
  assert.equal(first.change('addRepo', { path: a }).items.length, 1)
  assert.equal(first.select(id).path, realpathSync.native(a))
  const other = first.change('addRepo', { path: b }).selected
  first.change('defaultRepo', { repoId: other })
  first.remember('project:4', id)
  const second = open()
  assert.equal(second.list().preferred, other)
  assert.equal(second.list().recent['project:4'], id)
  assert.equal(second.select(id).name, '前端')
  assert.equal(second.select(other).branch, 'main')
  second.change('renameRepo', { repoId: other, name: '后端' })
  assert.equal(first.select(other).name, '后端')
  second.change('removeRepo', { repoId: id })
  assert.ok(existsSync(a))
  assert.equal(first.list().recent['project:4'], undefined)
  assert.throws(() => first.select(id), /选择/)
  assert.equal(repositories({ cwd: sub, file }).list().items[0].temporary, true)
})

test('目录浏览可进入中文子目录、返回父级，不列出文件和 Git 内部目录', async (t) => {
  const { browseFolders, folderShortcuts } = await import('./repositories.js')
  const cwd = mkdtempSync(join(tmpdir(), 'zbug-browser-'))
  t.after(() => rmSync(cwd, { recursive: true, force: true }))
  const dir = join(cwd, '前端 项目')
  execFileSync('git', ['init', '-q', dir])
  const sub = join(dir, 'src')
  mkdirSync(sub)
  const { writeFileSync } = await import('node:fs')
  writeFileSync(join(dir, 'secret.txt'), 'test')
  const page = await browseFolders(dir)
  assert.equal(page.git, true)
  assert.deepEqual(page.dirs, [{ name: 'src', path: sub }])
  assert.equal((await browseFolders(sub)).parent, dir)
  assert.equal((await browseFolders(sub)).dirs.length, 0)
  await assert.rejects(browseFolders('relative'), /完整路径/)
  await assert.rejects(browseFolders(join(dir, 'missing')), /无法读取/)
  assert.ok((await folderShortcuts()).some((i) => i.path === process.cwd()))
})
