import pLimit from 'p-limit'
import { limits } from './shared.js'
import { createHash } from 'node:crypto'
import { materials } from './materials.js'
export function check(ok, msg) {
  if (!ok) throw Error(msg)
}
export const account = (v) => String(v?.account ?? v ?? '')
export const clean = (v) =>
  String(v ?? '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()

export const visible = (b) => b.status !== 'closed'
function normalizeBug(b) {
  const status = String(b.status ?? '').toLowerCase()
  return {
    ...b,
    status: ['reopened', 'reactivated', 'activated', 'reopen'].includes(status)
      ? 'active'
      : status,
  }
}

// ZenTao v1 list endpoints display "confirmed" for an active, confirmed Bug.
// Keep detail status authoritative for commit and resolution checks.
function listBug(raw) {
  const b = normalizeBug(raw)
  if (b.status === 'confirmed') {
    b.status = 'active'
    b.confirmed = 1
  }
  return b
}

export function api(base, token, request = fetch) {
  async function call(path, body) {
    let r
    try {
      r = await request(base + path, {
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Token: token } : {}),
        },
        method: body ? 'POST' : 'GET',
        body: JSON.stringify(body),
        redirect: 'error',
        signal: AbortSignal.timeout(20000),
      })
    } catch (e) {
      throw Error(
        path +
          ' 请求失败，请检查网络、证书和地址。' +
          (e.cause?.code || e.name),
      )
    }
    const data = await r.json().catch(() => null)
    if (r.status === 401)
      throw Object.assign(new Error(path + ' 失败 HTTP 401，请重新登录'), {
        code: 'ZENTAO_UNAUTHORIZED',
      })
    check(
      r.ok && data && !['fail', 'error'].includes(data.status),
      path + ' 失败 HTTP ' + r.status + '，请检查 API 地址、登录凭据和权限。',
    )
    return data
  }

  // Share four request slots across all projects and their pagination.
  const limit = pLimit(limits.parallel)
  const readPage = (url) => limit(call, url)
  async function pages(path, field, accept) {
    const seen = new Set()
    async function read(page) {
      const d = await readPage(
        path +
          '?page=' +
          page +
          '&limit=500' +
          (field === 'bugs' ? '&browseType=unclosed' : ''),
      )
      const items = d[field]
      check(Array.isArray(items), path + ' 返回格式异常')
      const before = seen.size
      for (const item of items) {
        const id = String(item.id)
        check(/^[1-9]\d*$/.test(id), path + ' 编号无效')
        seen.add(id)
        accept(item, id)
      }
      return {
        total: d.total,
        limit: Number(d.limit),
        size: items.length,
        added: seen.size - before,
      }
    }
    const first = await read(1)
    if (
      first.total != null &&
      first.limit > 0 &&
      first.limit === first.size &&
      field === 'bugs'
    ) {
      const count = Math.ceil(Number(first.total) / first.limit)
      for (let page = 2; page <= count; page += limits.parallel) {
        await Promise.all(
          Array.from(
            { length: Math.min(limits.parallel, count - page + 1) },
            (_, i) => read(page + i),
          ),
        )
      }
      check(seen.size >= Number(first.total), path + ' 分页不完整，请重试')
      return
    }
    let current = first
    for (
      let page = 2;
      current.total != null ? seen.size < Number(current.total) : current.size;
      page++
    ) {
      check(current.added > 0, path + ' 分页未返回新数据，请重试')
      current = await read(page)
    }
  }
  async function catalog() {
    async function names(field) {
      const map = new Map()
      await pages('/' + field, field, (item, id) =>
        map.set(id, clean(item.name)),
      )
      return map
    }
    const [projects, products] = await Promise.all([
      names('projects'),
      names('products'),
    ])
    return { projects, products }
  }
  async function list(products, projects = [], onProgress) {
    const rows = new Map()
    const sorted = () => [...rows.values()].sort((a, b) => b.id - a.id)
    onProgress?.(sorted)
    const statuses = new Map(),
      conflicts = new Set()
    const reads = []
    for (const [kind, ids] of [
      ['project', projects],
      ['product', products],
    ]) {
      for (const scope of ids) {
        reads.push(
          pages('/' + kind + 's/' + scope + '/bugs', 'bugs', (raw, id) => {
            const b = listBug(raw)
            if (statuses.has(id) && statuses.get(id) !== b.status)
              conflicts.add(id)
            statuses.set(id, b.status)
            if (!visible(b)) {
              rows.delete(id)
              return
            }
            const old = rows.get(id)
            const { title, status, pri, severity, assignedTo } = b
            const row = old ?? {
              id: b.id,
              title,
              status,
              confirmed: b.confirmed,
              activatedCount: b.activatedCount,
              pri,
              severity,
              assignedTo,
              ...ownership(b),
            }
            row[kind] = scope
            rows.set(id, row)
          }),
        )
      }
    }
    await Promise.all(reads)
    await Promise.all(
      [...conflicts].map(async (id) => {
        const d = await readPage('/bugs/' + id)
        const b = normalizeBug(d.bug ?? d)
        check(String(b.id) === id, 'Bug 详情编号不匹配')
        if (!visible(b)) return rows.delete(id)
        rows.set(id, { ...b, ...ownership(b) })
      }),
    )
    return sorted()
  }
  async function detail(id, scope, { includeClosed = false } = {}) {
    const d = await call('/bugs/' + id)
    const b = normalizeBug(d.bug ?? d)
    const { project, product } = ownership(b)
    const allowed = scope.projects
      ? scope.projects.has(project) || scope.products.has(product)
      : (scope.project || scope.product) &&
        (scope.project === undefined || scope.project === project) &&
        scope.product === product
    check(String(b.id) === id && allowed, 'Bug 编号、项目或产品不匹配')
    check(includeClosed || visible(b), '该单已关闭，请刷新列表')
    return b
  }
  async function resolve(job) {
    const { id, me, sha, stamp, build } = job
    const current = () => detail(id, job)
    const before = await current()
    const done = (b) =>
      b.status === 'resolved' &&
      b.resolution === 'fixed' &&
      account(b.assignedTo) === me
    if (done(before)) return
    check(
      before.status === 'active' && snapshot(before) === stamp,
      '单据已变化，已停止回写，请在禅道核对',
    )
    await call('/bugs/' + id + '/resolve', {
      resolution: 'fixed',
      assignedTo: me,
      resolvedBuild: build,
      comment: job.commits
        ? job.commits
            .map((c) => clean(c.name) + ' · Git commit ' + c.sha)
            .join('\n')
        : 'Git commit ' + sha,
    })
    check(
      done(await current()),
      '状态、解决方案或指派人未通过核验，请在禅道核对',
    )
  }

  async function bugForm(id, kind, body) {
    check(
      /^[1-9]\d*$/.test(id) && ['assign', 'resolve'].includes(kind),
      '无效操作',
    )
    const url = new URL('/index.php', base)
    url.search = new URLSearchParams({
      m: 'bug',
      f: kind === 'assign' ? 'assignTo' : 'resolve',
      bugID: id,
      t: 'json',
    })
    const r = await request(url.href, {
      headers: { Token: token },
      method: body ? 'POST' : 'GET',
      body: body ? new URLSearchParams(body) : undefined,
      redirect: 'error',
      signal: AbortSignal.timeout(15000),
    })
    const result = await r.json().catch(() => null)
    check(
      r.ok && result && result.status !== 'fail' && result.result !== 'fail',
      '禅道操作失败，请核对权限和原单',
    )
    if (body) return
    const d =
      typeof result.data === 'string' ? JSON.parse(result.data) : result.data
    check(String(d?.bug?.id) === id && d.users, '无法获取该工单的可指派人员')
    return {
      users: Object.entries(d.users)
        .filter(([k]) => k && k !== 'closed' && k !== '0')
        .map(([k, v]) => [k, clean(v).replace(/^[a-z]:/i, '')]),
      builds: (d.builds || [])
        .filter((x) => x.value)
        .map((x) => [String(x.value), clean(x.text)]),
    }
  }
  async function changeBug(id, kind, fields) {
    if (kind === 'assign') return bugForm(id, kind, fields)
    check(kind === 'resolve', '无效操作')
    return call('/bugs/' + id + '/resolve', fields)
  }
  return {
    bugForm,
    changeBug,
    call,
    list,
    detail,
    resolve,
    catalog,
    materials: (b) => materials(b, base, token, request),
  }
}
export function ownership(b) {
  const id = (v) => String(v?.id ?? v ?? '').replace(/^0$/, '')
  return { project: id(b.project), product: id(b.product) }
}
export function scopeName(b, catalog) {
  const { project, product } = ownership(b)
  return (
    [catalog.projects.get(project), catalog.products.get(product)]
      .filter(Boolean)
      .join(' / ') || '未分类'
  )
}
export const snapshot = (b) =>
  createHash('sha256')
    .update(
      JSON.stringify([
        b.lastEditedDate,
        b.title,
        b.steps,
        account(b.assignedTo),
      ]),
    )
    .digest('hex')
