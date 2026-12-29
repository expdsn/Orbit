import { z } from 'zod'
import { busy, retryable, scopeKey, limits, origin as defaultOrigin } from './shared.js'
import pLimit from 'p-limit'
import open from 'open'
import { history } from './history.js'
import { getDataDir, loadConfig, saveConfig } from './platform.js'
import { AI_PROVIDERS, REASONING_EFFORTS, detectAiClis } from './ai-cli.js'
import { fork } from 'node:child_process'
import { existsSync } from 'node:fs'
import {
  repositories,
  repositoryEnv,
  browseFolders,
  folderShortcuts,
} from './repositories.js'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { validateContext } from './context.js'
import {
  account,
  clean,
  snapshot,
  check,
  scopeName,
  visible,
  ownership,
} from './api.js'

const bugId = z.string().regex(/^[1-9]\d*$/)
const batchIds = z
  .array(bugId)
  .min(1)
  .max(50)
  .refine((ids) => new Set(ids).size === ids.length)
const targetList = z
  .array(z.object({ repoId: z.string().min(1), branch: z.string().min(1) }))
  .nonempty()
  .refine((rows) => new Set(rows.map((r) => r.repoId)).size === rows.length)
const providerIds = AI_PROVIDERS.map((p) => p.id)
const notifySchema = z.object({
  title: z.string().min(1).max(200),
  body: z.string().max(1000).optional(),
})
const aiOverrideSchema = z
  .object({
    model: z.string().max(128).optional(),
    reasoning: z.enum(REASONING_EFFORTS).optional(),
  })
  .optional()
const settingsSchema = z.object({
  currentVersion: z.string().max(64).optional(),
  ai: z
    .object({
      provider: z.enum(providerIds),
      model: z.string().max(128).optional(),
      reasoning: z.enum(REASONING_EFFORTS).optional(),
      path: z.string().max(512).optional(),
      extraArgs: z.string().max(512).optional(),
      modelsByProvider: z
        .record(z.string(), z.array(z.string().min(1).max(128)).max(50))
        .optional(),
    })
    .optional(),
})
const folder = import.meta.dirname
const demoRows = [
  '订单列表切换分页后筛选条件被重置',
  '用户登录偶发白屏，刷新后恢复正常',
  '导出 Excel 时中文文件名显示乱码',
  '移动端商品详情页价格显示错位',
  '批量删除成员后列表数据未及时更新',
  '支付回调重复触发导致订单重复扣款',
  '搜索框输入特殊字符后页面报错',
  '深色模式下弹窗关闭按钮对比度不足',
  '角色权限修改后未立即生效',
  '购物车数量调整时合计金额计算错误',
  '通知中心未读数与列表数量不一致',
  '表单提交后按钮仍可重复点击',
].map((title, i) => ({
  id: String(1086 - i),
  title,
  project: String((i % 2) + 1),
  product: i % 4 === 0 ? '' : String((i % 3) + 1),
  severity: [2, 1, 3, 4, 3, 1, 2, 4, 2, 2, 3, 3][i],
  pri: [1, 1, 3, 4, 2, 1, 2, 4, 2, 1, 3, 2][i],
  assignedTo: ['林晓', '张扬', '陈宇', '周宁', '张扬'][i % 5],
  status: [2, 8, 9].includes(i)
    ? 'resolved'
    : [4, 10].includes(i)
      ? 'closed'
      : 'active',
  steps: i
    ? '复现问题并核对修复后的页面行为。此为演示工单。'
    : '在订单列表选择「待发货」，切换到第 2 页。<br>实际结果：状态恢复为全部。<br>预期结果：保留待发货筛选条件。',
}))
export function session(auth, readOnly) {
  const demo = !auth,
    me = auth?.me ?? '张扬'
  const projects = readOnly ? null : repositories({ demo })
  const store =
    auth?.current && !readOnly ? history(getDataDir(), me) : null
  const tasks = store?.records || []
  const writing = new Set()
  const queue = []
  let paused = false
  function selectTargets(requested) {
    check(targetList.safeParse(requested).success, '请选择不重复的代码项目')
    const targets = requested.map(({ repoId, branch }) => {
      const repo = projects.select(repoId)
      check(repo.branch === branch, repo.name + ' 分支已变更，请重新选择并核对')
      return { ...repo, repoId }
    })
    return targets
  }
  function pump() {
    if (active || paused || !queue.length || !valid()) return
    const item = queue.shift()
    try {
      start(item.id, item.stamp, {}, null, false, {
        item,
        targets: item.targets,
        scope: item.scope,
        ai: item.ai,
      })
    } catch (e) {
      item.phase = 'failed'
      item.error = e.message
      store?.save(item)
      queueMicrotask(pump)
    }
  }
  function finishTask() {
    const t = active
    active = worker = null
    store?.save(t)
    paused =
      !!queue.length &&
      !['done', 'committed'].includes(t.phase) &&
      (!!t.diff || !!t.sha || t.partial === true)
    queueMicrotask(pump)
  }
  async function enqueue({ ids, targets, ai }) {
    check(batchIds.safeParse(ids).success, '请选择 1 到 50 张不同工单')
    check(catalog, '请先同步列表')
    const parsedAi = aiOverrideSchema.safeParse(ai)
    check(parsedAi.success, 'AI 参数格式无效')
    const repos = selectTargets(targets)
    const batch = await pLimit(limits.parallel).map(ids, async (id) => {
      const { b, row } = await live(id)
      check(b.status === 'active', '#' + id + ' 已不在激活状态')
      return {
        uid: randomUUID(),
        id,
        title: row.title,
        phase: 'queued',
        time: Date.now(),
        stamp: snapshot(b),
        scope: scopeKey(row),
        targets: repos,
        repo: repos[0].path,
        ...(parsedAi.data ? { ai: parsedAi.data } : {}),
      }
    })
    check(valid(), '登录已失效')
    for (const item of batch) {
      check(!writing.has(item.id), '该单正在更新')
      const last = tasks.find((t) => t.id === item.id && !t.archived)
      check(
        !last || !(busy(last) || retryable(last)),
        '#' + item.id + ' 已有任务，请查看修复任务',
      )
    }
    queue.push(...batch)
    tasks.unshift(...batch)
    batch.forEach((t) => store?.save(t))
    pump()
    return { count: batch.length }
  }
  const checkpoints = new WeakMap()
  let ended = false
  function invalidate() {
    if (ended) return
    ended = true
    cached = progress = catalog = null
    queue.length = 0
    tasks.length = 0
    if (worker?.connected && active?.phase === 'review') worker.send('cancel')
  }
  function valid() {
    if (!ended && auth?.current && !auth.current()) invalidate()
    return !ended
  }
  let catalog, worker, active
  const watched = new Set()
  function watch(id) {
    watched.delete(id)
    watched.add(id)
    if (watched.size > 12) watched.delete(watched.values().next().value)
  }
  const rows = structuredClone(demoRows.filter(visible))
  async function list() {
    const scopes = demo
      ? {
          projects: new Map([
            ['1', '商城迭代'],
            ['2', '平台升级'],
          ]),
          products: new Map([
            ['1', '商城管理端'],
            ['2', '用户中心'],
            ['3', '运营平台'],
          ]),
        }
      : await auth.client.catalog()
    catalog = scopes
    const bugs = demo
      ? rows
      : await auth.client.list(
          scopes.products.keys(),
          scopes.projects.keys(),
          (read) => {
            progress = () => format(read(), scopes)
          },
        )
    const result = format(bugs, scopes)
    // A reactivated issue can be missing from a paginated list until the next sync.
    if (!demo && watched.size) {
      const indexed = new Map(result.bugs.map((row) => [row.id, row]))
      await pLimit(3).map(watched, async (id) => {
        if (ended) return
        const current = await auth.client
          .detail(id, scopes, { includeClosed: true })
          .catch(() => null)
        if (!current) return
        if (!visible(current)) return indexed.delete(id)
        indexed.set(
          id,
          format([{ ...current, ...ownership(current) }], scopes).bugs[0],
        )
      })
      result.bugs = [...indexed.values()].sort((a, b) => b.id - a.id)
    }
    return { ...result, synced: Date.now() }
  }
  function format(bugs, scopes) {
    return {
      demo,
      readOnly,
      me,
      origin: auth?.origin || defaultOrigin,
      currentVersion: loadConfig().currentVersion,
      displayName: auth?.displayName || me,
      fromEnv: !!auth?.fromEnv,
      projects: [...scopes.projects],
      products: [...scopes.products],
      bugs: bugs.map((b) => ({
        id: String(b.id),
        title: clean(b.title),
        product: b.product,
        project: b.project,
        name: scopeName(b, scopes),
        status: b.status,
        confirmed: Number(b.confirmed) === 1,
        activatedCount: Number(b.activatedCount) || 0,
        pri: clean(b.pri),
        severity: clean(b.severity),
        owner: account(b.assignedTo),
        person: clean(b.assignedTo?.realname || account(b.assignedTo)),
      })),
    }
  }
  function start(id, stamp, input, prior, commitOnly = false, selection = {}) {
    check(!writing.has(id), '该单正在更新')
    check(!queue.some((t) => t.id === id), '此单已在队列中')
    check(!active, '当前仓库已有任务在运行或等待确认')
    check(
      prior?.sha || (typeof stamp === 'string' && /^[a-f0-9]{64}$/.test(stamp)),
      '请重新打开详情',
    )
    let context = validateContext(input)
    const requested = prior?.targets ??
      selection.targets ?? [
        {
          repoId: selection.repoId ?? (demo ? 'shop' : null),
          branch: selection.branch ?? (demo ? 'main' : null),
        },
      ]
    const targets = selectTargets(requested)
    context.targets = targets
    if (selection.ai) context.ai = selection.ai
    const target = targets[0]
    const branch = target.branch
    if (prior?.phase === 'needs_info')
      check(context.note || context.files.length, '请补充说明或图片')
    if (prior) {
      check(tasks.find((t) => t.id === id) === prior, '请打开最新一次任务')
      context.previous = (prior.report || prior.error || prior.phase).slice(
        0,
        4000,
      )
      context.resume = checkpoints.get(prior)
      context.verifyOnly = prior.phase === 'needs_verification'
    }
    if (commitOnly) context.commitOnly = true
    if (!prior)
      projects.remember(
        selection.scope,
        targets.map((x) => x.id),
      )
    const task = commitOnly
      ? prior
      : {
          id,
          targets,
          repoId: target.id,
          repo: target.path,
          repoName: target.name,
          branch,
          uid: selection.item?.uid ?? randomUUID(),
          title: selection.item?.title || prior?.title || selection.title,
          phase: 'checking',
          time: Date.now(),
          imageCount: context.files.length,
          hasNote: !!context.note,
          attempt: (prior?.attempt || 0) + 1,
          ...(prior?.sha ? { sha: prior.sha } : {}),
          ...(prior?.commits ? { commits: prior.commits } : {}),
        }
    if (context.resume) checkpoints.set(task, context.resume)
    if (commitOnly) {
      task.phase = 'committing'
      delete task.error
    } else {
      if (selection.item) tasks.splice(tasks.indexOf(selection.item), 1)
      tasks.unshift(task)
    }
    store?.save(task)
    active = task
    if (demo) {
      if (commitOnly) {
        task.phase = 'committed'
        task.sha = '演示提交（未写入 Git）'
        finishTask()
        return task
      }
      task.phase = 'running'
      const scenario =
        !prior &&
        { 1085: 'needs_info', 1083: 'needs_verification', 1081: 'failed' }[id]
      if (scenario) {
        setTimeout(() => {
          task.phase = scenario
          if (scenario === 'needs_verification')
            task.diff =
              '--- a/product.css\n+++ b/product.css\n@@ -1 +1 @@\n-.price { position: absolute; }\n+.price { position: static; }'
          task.report = {
            needs_info: '请补充复现步骤和浏览器版本。',
            needs_verification: '缺少移动端测试环境，请提供验证条件。',
            failed: '模拟回归测试未通过，请补充线索后重试。',
          }[scenario]
          finishTask()
        }, 1000)
        return task
      }
      setTimeout(
        () =>
          Object.assign(task, {
            phase: 'review',
            report: '模拟测试通过 · 以下为演示差异，不会修改文件。',
            diff: targets
              .map(
                (x) =>
                  '【' +
                  x.name +
                  ' · ' +
                  x.branch +
                  '】\n--- a/view.ts\n+++ b/view.ts\n@@ -1 +1 @@\n- load(page)\n+ load(page, filters)',
              )
              .join('\n\n'),
          }),
        2200,
      )
      return task
    }
    const end = (code) => {
      if (active !== task) return
      watch(id)
      cached = null
      if (task.partial) {
        task.phase = 'partial'
        finishTask()
        return
      }
      if (commitOnly) {
        task.phase = task.sha ? 'committed' : 'needs_verification'
        if (!task.sha && !task.error)
          task.error = '未生成提交，请核对工作区后重试。'
        finishTask()
        return
      }
      task.phase =
        code !== 0 || task.error
          ? 'failed'
          : retryable({ phase: task.outcome })
            ? task.outcome
            : task.phase === 'canceling'
              ? 'canceled'
              : task.sha
                ? 'done'
                : 'failed'
      finishTask()
    }
    try {
      const workerEntry = existsSync(join(folder, 'server.mjs'))
        ? join(folder, 'server.mjs')
        : join(folder, 'server.js')
      worker = fork(workerEntry, ['--worker', prior?.sha ? 'retry' : id], {
        cwd: target.path,
        serialization: 'advanced',
        env: {
          ...repositoryEnv(),
          ZENTAO_ORIGIN: auth.origin || defaultOrigin,
          ZENTAO_TOKEN: auth.token,
          ZENTAO_STAMP: stamp,
          ZENTAO_BRANCH: branch,
          ZENTAO_ME: me,
          ZENTAO_SHA: prior?.sha || '',
          ZENTAO_ID: id,
        },
        stdio: ['ignore', 'inherit', 'inherit', 'ipc'],
      })
      worker.on('message', (m) => {
        if (m.checkpoint) {
          checkpoints.set(task, m.checkpoint)
          return
        }
        if (ended && m.phase === 'review') {
          worker.send('cancel')
          return
        }
        if (ended && m.requestContext) {
          worker.send(null)
          return
        }
        if (m.requestContext && context) {
          worker.send(context)
          context = null
          return
        }
        Object.assign(task, m)
      })
      worker.on('error', (e) => {
        task.error = e.message
        end(1)
      })
      worker.once('exit', end)
    } catch (e) {
      task.error = e.message
      end(1)
    }
    return task
  }
  let syncing, progress, cached
  async function live(id) {
    if (!catalog && syncing) await syncing
    const b = demo
      ? rows.find((b) => b.id === id)
      : await auth.client.detail(id, catalog)
    check(b, '找不到工单')
    watch(id)
    const row = format([{ ...b, ...ownership(b) }], catalog).bugs[0]
    if (cached) {
      const old = cached.bugs.find((x) => x.id === id)
      if (old) Object.assign(old, row)
      else cached.bugs.unshift(row)
    }
    return { b, row }
  }
  async function handle(input) {
    const { action, id, uid, stamp, force, context, repoId } = input
    if (action === 'repos')
      return readOnly ? null : { ...projects.list(), demo }
    if (readOnly)
      check(
        [
          'list',
          'progress',
          'tasks',
          'detail',
          'openTicket',
          'notify',
          'focusWindow',
          'getSettings',
          'saveSettings',
        ].includes(action),
        '当前为只读模式',
      )
    if (action === 'notify') {
      const parsed = notifySchema.safeParse(input)
      check(parsed.success, '通知内容无效')
      if (process.env.ORBIT_DESKTOP === '1') {
        process.stdout.write(
          JSON.stringify({
            type: 'notify',
            title: parsed.data.title,
            body: parsed.data.body || '',
          }) + '\n',
        )
        return { ok: true, native: true }
      }
      return { ok: true, native: false }
    }
    if (action === 'focusWindow') {
      if (process.env.ORBIT_DESKTOP === '1') {
        process.stdout.write(JSON.stringify({ type: 'focus' }) + '\n')
      }
      return { ok: true }
    }
    if (action === 'getSettings') {
      const cfg = loadConfig()
      return {
        currentVersion: cfg.currentVersion,
        ai: cfg.ai,
        providers: detectAiClis(cfg.ai),
      }
    }
    if (action === 'saveSettings') {
      const parsed = settingsSchema.safeParse(input)
      check(parsed.success, '配置格式无效')
      const patch = {}
      if (parsed.data.currentVersion !== undefined)
        patch.currentVersion = parsed.data.currentVersion.trim()
      if (parsed.data.ai) {
        patch.ai = {
          provider: parsed.data.ai.provider,
          model: (parsed.data.ai.model || '').trim(),
          reasoning: parsed.data.ai.reasoning || '',
          path: (parsed.data.ai.path || '').trim(),
          extraArgs: (parsed.data.ai.extraArgs || '').trim(),
          ...(parsed.data.ai.modelsByProvider !== undefined
            ? { modelsByProvider: parsed.data.ai.modelsByProvider }
            : {}),
        }
      }
      const next = saveConfig(patch)
      return {
        currentVersion: next.currentVersion,
        ai: next.ai,
        providers: detectAiClis(next.ai),
      }
    }
    if (action === 'openTicket') {
      check(!demo, '演示工单无禅道原单')
      const ticket = String(id ?? '')
      check(bugId.safeParse(ticket).success, '工单编号无效')
      const url =
        (auth?.origin || defaultOrigin) +
        '/index.php?m=bug&f=view&bugID=' +
        ticket
      await open(url)
      return { ok: true, url }
    }
    if (action === 'inspectRepo') return projects.select(repoId)
    if (action === 'browseFolders') return browseFolders(input.path)
    if (action === 'folderShortcuts') return folderShortcuts()
    if (
      ['addRepo', 'removeRepo', 'defaultRepo', 'renameRepo'].includes(action)
    ) {
      check(
        action !== 'removeRepo' ||
          (!active?.targets.some((t) => t.id === repoId) &&
            !queue.some((q) => q.targets.some((t) => t.id === repoId))),
        '当前项目有正在执行的任务',
      )
      return projects.change(action, input)
    }
    if (action === 'progress') return progress?.() ?? null
    if (action === 'list') {
      if (syncing) return syncing
      if (!force && cached && Date.now() - cached.synced < 60000) return cached
      cached = null
      syncing = list()
        .then((result) => (ended ? null : (cached = result)))
        .finally(() => {
          syncing = null
          progress = null
        })
      return syncing
    }
    if (action === 'enqueue') return enqueue(input)
    if (action === 'dequeue') {
      const index = queue.findIndex((t) => t.uid === uid)
      check(index >= 0, '此任务已开始或已移除')
      const [t] = queue.splice(index, 1)
      t.phase = 'removed'
      store?.save(t)
      if (!queue.length) paused = false
      return t
    }
    if (action === 'resumeQueue') {
      paused = false
      pump()
      return { ok: true }
    }
    if (action === 'tasks')
      return tasks.map(({ diff, report, ...rest }) =>
        rest.phase === 'queued'
          ? {
              ...rest,
              position: queue.findIndex((t) => t.uid === rest.uid) + 1,
              paused,
            }
          : rest,
      )
    if (action === 'task') return tasks.find((t) => t.uid === uid) ?? null
    if (action === 'commitLocal') {
      const task = tasks.find((t) => t.uid === uid)
      check(
        task?.phase === 'needs_verification' &&
          !task.archived &&
          tasks.find((t) => t.id === task.id) === task &&
          !task.sha &&
          task.diff,
        '仅有代码差异的待验证任务可以直接提交',
      )
      const stamp = demo
        ? snapshot(rows.find((b) => b.id === task.id))
        : checkpoints.get(task)?.stamp
      return start(task.id, stamp, {}, task, true)
    }
    if (action === 'retry') {
      const prior = tasks.find((t) => t.uid === uid)
      check(prior && retryable(prior), '任务不可重试')
      if (prior.sha) return start(prior.id, null, {}, prior)
      const { b } = await live(prior.id)
      check(
        !ended && valid() && b.status === 'active',
        '工单已不在激活状态，请刷新',
      )
      return start(prior.id, snapshot(b), context, prior)
    }
    if (action === 'approve' || action === 'cancel') {
      check(active?.uid === uid && active?.phase === 'review', '此审查已过期')
      const t = active
      cached = null
      t.phase = action === 'approve' ? 'committing' : 'canceling'
      if (demo) {
        t.phase = action === 'approve' ? 'done' : 'canceled'
        if (t.phase === 'done')
          t.commits = t.targets.map((x) => ({ name: x.name, sha: '模拟提交' }))
        if (t.phase === 'done')
          Object.assign(
            rows.find((b) => b.id === t.id),
            { status: 'resolved', assignedTo: me },
          )
        finishTask()
      } else worker.send(action)
      return t
    }
    check((catalog || syncing) && bugId.safeParse(id).success, '无效单号')
    if (action === 'bugOptions' || action === 'changeBug') {
      const { kind, assignedTo, comment = '', resolvedBuild } = input
      check(['assign', 'resolve'].includes(kind), '操作无效')
      const options = demo
        ? {
            users: [...new Set([me, ...rows.map((r) => r.assignedTo)])].map(
              (n) => [n, n],
            ),
            builds: [['trunk', '主干']],
          }
        : await auth.client.bugForm(id, kind)
      const { b, row } = await live(id)
      check(
        valid() &&
          !writing.has(id) &&
          active?.id !== id &&
          !queue.some((q) => q.id === id),
        '该单正在处理，请稍后操作',
      )
      check(
        b.status === 'active' || (kind === 'assign' && b.status === 'resolved'),
        '当前状态不支持此操作',
      )
      if (action === 'bugOptions')
        return { ...options, row, stamp: snapshot(b) }
      check(
        stamp === snapshot(b) && input.status === b.status,
        '工单已变化，请重新打开',
      )
      check(
        options.users.some(([key]) => key === assignedTo),
        '请选择可指派人员',
      )
      check(
        typeof comment === 'string' && comment.length <= 2000,
        '备注最多 2000 字',
      )
      const fields = {
        assignedTo,
        comment: comment
          .replaceAll('&', '&amp;')
          .replaceAll('<', '&lt;')
          .replaceAll('>', '&gt;'),
      }
      if (kind === 'resolve') {
        check(
          options.builds.some(([key]) => key === resolvedBuild),
          '请选择解决版本',
        )
        Object.assign(fields, { resolution: 'fixed', resolvedBuild })
      } else check(account(b.assignedTo) !== assignedTo, '请选择其他指派人')
      writing.add(id)
      try {
        if (demo)
          Object.assign(
            b,
            fields,
            kind === 'resolve' ? { status: 'resolved' } : {},
          )
        else await auth.client.changeBug(id, kind, fields)
        const after = await live(id)
        check(
          account(after.b.assignedTo) === assignedTo &&
            (kind === 'assign'
              ? after.b.status === row.status
              : after.b.status === 'resolved' &&
                after.b.resolution === 'fixed'),
          '更新结果未通过核验',
        )
        return after.row
      } catch (e) {
        throw Error('未能确认更新结果，请先查看禅道原单。' + e.message)
      } finally {
        writing.delete(id)
        cached = null
      }
    }
    if (action === 'start') {
      const { b, row } = await live(id)
      check(
        valid() && b.status === 'active' && snapshot(b) === stamp,
        '工单已变化，请重新打开',
      )
      const parsedAi = aiOverrideSchema.safeParse(input.ai)
      check(parsedAi.success, 'AI 参数格式无效')
      const scope = scopeKey(row)
      return start(id, stamp, context, null, false, {
        repoId,
        branch: input.branch,
        title: row.title,
        targets: input.targets,
        scope,
        ai: parsedAi.data,
      })
    }
    check(action === 'detail', '未知操作')
    const { b, row } = await live(id)
    const content = await auth?.client.materials?.(b)
    return {
      row,
      images:
        content?.images.map((img) =>
          img
            ? 'data:image/' +
              img.type +
              ';base64,' +
              img.buffer.toString('base64')
            : null,
        ) ?? [],
      steps:
        content?.steps ??
        String(b.steps || '')
          .split(/<br\s*\/?>|<\/p>|\n/i)
          .map(clean)
          .filter(Boolean)
          .join('\n'),
      stamp: snapshot(b),
      status: b.status,
      title: clean(b.title),
    }
  }
  return { valid, handle, invalidate, auth }
}
