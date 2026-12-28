import { saveJSON } from './io.js'
import { getDataDir } from './platform.js'
import { execFileSync } from 'node:child_process'
import { readdir, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, dirname, isAbsolute, join } from 'node:path'
import { existsSync, mkdirSync, readFileSync, realpathSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { check } from './api.js'

export function repositoryEnv() {
  const env = { ...process.env }
  for (const key of Object.keys(env))
    if (
      /^GIT_(DIR|WORK_TREE|INDEX_FILE|COMMON_DIR|OBJECT_DIRECTORY|ALTERNATE_OBJECT_DIRECTORIES|PREFIX|CEILING_DIRECTORIES)$/i.test(
        key,
      )
    )
      delete env[key]
  return env
}
const identity = (path) =>
  createHash('sha256')
    .update(process.platform === 'win32' ? path.toLowerCase() : path)
    .digest('hex')
function inspect(path) {
  check(
    typeof path === 'string' && isAbsolute(path),
    '请选择 Git 项目目录或填写完整路径',
  )
  try {
    const git = (...args) =>
      execFileSync('git', args, {
        cwd: path,
        env: repositoryEnv(),
        encoding: 'utf8',
        windowsHide: true,
        timeout: 6000,
        stdio: ['ignore', 'pipe', 'pipe'],
      }).trim()
    const root = realpathSync.native(git('rev-parse', '--show-toplevel'))
    const branch = git('branch', '--show-current')
    return { id: identity(root), path: root, name: basename(root), branch }
  } catch {
    throw Error('无法打开 Git 仓库，请确认目录存在且可访问。')
  }
}

export async function browseFolders(input = '') {
  check(typeof input === 'string', '目录路径无效')
  const path = input.trim().replace(/^"(.*)"$/, '$1') || process.cwd()
  check(
    isAbsolute(path) &&
      (process.platform !== 'win32' || /^[a-z]:[\\/]/i.test(path)),
    '请输入本机目录的完整路径',
  )
  let entries
  try {
    entries = await readdir(path, { withFileTypes: true })
  } catch {
    throw Error('无法读取该目录，请检查路径和访问权限，或选择其他目录。')
  }
  const dirs = entries
    .filter((item) => item.isDirectory() && item.name !== '.git')
    .map((item) => ({ name: item.name, path: join(path, item.name) }))
    .sort((a, b) => a.name.localeCompare(b.name, 'zh-CN', { numeric: true }))
  return {
    path: join(path, '.'),
    parent: dirname(join(path, '.')),
    dirs,
    git: entries.some((e) => e.name === '.git'),
  }
}

export async function folderShortcuts() {
  const shortcuts = [
    { name: '启动目录', path: process.cwd() },
    { name: '用户目录', path: homedir() },
  ]
  const roots =
    process.platform === 'win32'
      ? [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'].map((letter) => letter + ':\\')
      : ['/', join(homedir(), 'Desktop'), join(homedir(), 'Documents')]
  const drives = await Promise.all(
    roots.map(async (path) => {
      try {
        if ((await stat(path)).isDirectory()) return { name: path, path }
      } catch {}
    }),
  )
  return [...shortcuts, ...drives.filter(Boolean)]
}

export function repositories({
  demo = false,
  cwd = process.cwd(),
  file = join(getDataDir(), 'repositories.json'),
} = {}) {
  let launch
  if (!demo) {
    try {
      launch = inspect(cwd)
    } catch {}
  }
  const samples = [
    { id: 'shop', path: 'demo-shop', name: '商城前端', branch: 'main' },
    {
      id: 'service',
      path: 'demo-service',
      name: '订单服务',
      branch: 'develop',
    },
  ]
  let memory = { items: demo ? samples : [], preferred: '', recent: {} }
  function read() {
    if (demo || !existsSync(file)) return structuredClone(memory)
    const state = JSON.parse(readFileSync(file, 'utf8'))
    check(Array.isArray(state.items) && state.recent, '项目配置格式错误')
    return state
  }
  function save(state) {
    if (demo) {
      memory = state
      return
    }
    mkdirSync(dirname(file), { recursive: true })
    saveJSON(file, state)
  }
  function list() {
    const state = read()
    if (launch && !state.items.some((x) => x.id === launch.id))
      state.items.unshift({ ...launch, temporary: true })
    return {
      ...state,
      preferred: state.preferred || launch?.id || state.items[0]?.id || '',
    }
  }
  function change(action, { repoId, path, name }) {
    const state = read()
    const label = String(name ?? '').trim()
    check(label.length <= 64, '项目名称最多 64 个字符')
    if (action === 'addRepo') {
      const entry = inspect(
        String(path ?? '')
          .trim()
          .replace(/^"(.*)"$/, '$1'),
      )
      const old = state.items.find((x) => x.id === entry.id)
      if (old) entry.name = label || old.name
      else if (label) entry.name = label
      if (old) Object.assign(old, entry)
      else state.items.push(entry)
      repoId = entry.id
    } else {
      const entry = state.items.find((x) => x.id === repoId)
      check(entry, '项目已移除，请重新选择')
      if (action === 'defaultRepo') state.preferred = repoId
      else if (action === 'removeRepo') {
        state.items = state.items.filter((x) => x.id !== repoId)
        if (state.preferred === repoId) state.preferred = ''
        for (const key in state.recent) {
          const ids = [state.recent[key]].flat().filter((id) => id !== repoId)
          if (!ids.length) delete state.recent[key]
          else state.recent[key] = ids.length === 1 ? ids[0] : ids
        }
      } else if (action === 'renameRepo') {
        check(label, '请输入项目名称')
        entry.name = label
      } else throw Error('未知项目操作')
    }
    save(state)
    return { ...list(), selected: repoId }
  }
  function select(id) {
    const entry = list().items.find((x) => x.id === id)
    check(entry, '请先添加并选择代码项目')
    if (demo && samples.some((x) => x.id === id)) return entry
    const live = inspect(entry.path)
    check(live.id === entry.id, '仓库位置已变化，请重新添加')
    check(live.branch, '请在此仓库切换到一个本地分支')
    return { ...entry, branch: live.branch }
  }
  function remember(scope, selection) {
    if (!scope) return
    const state = read()
    const ids = [selection].flat()
    if (!ids.every((id) => state.items.some((x) => x.id === id))) return
    state.recent[scope] = ids.length === 1 ? ids[0] : ids
    save(state)
  }
  return { list, change, select, remember }
}
