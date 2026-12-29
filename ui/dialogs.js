import { reactive } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { api, labels } from './client.js'
import { limits, retryable } from '../shared.js'

function read(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result)
    reader.onerror = () => reject(Error('无法读取图片'))
    reader.readAsDataURL(file)
  })
}
export function useDialogs({
  data,
  selected,
  bug,
  merge,
  taskFor,
  active,
  latest,
  tab,
  poll,
  projects,
  settings,
}) {
  function open(kind, fields = {}) {
    d.panel = {
      kind,
      note: '',
      files: [],
      pending: false,
      aiModel: settings?.ai?.model || '',
      aiReasoning: settings?.ai?.reasoning || '',
      ...fields,
    }
    return d.panel
  }
  async function request(p, fn) {
    if (p.pending) return
    p.pending = true
    p.error = ''
    try {
      await fn()
    } catch (e) {
      if (e !== 'cancel' && e !== 'close') {
        if (d.panel === p) p.error = e.message
        else ElMessage.error(e.message)
      }
    } finally {
      p.pending = false
    }
  }
  async function context(p) {
    return {
      note: p.note,
      images: await Promise.all(
        p.files.map((file) => file.url || file.loading),
      ),
    }
  }
  const d = reactive({
    panel: null,
    close() {
      d.panel = null
    },
    async detail(id) {
      const p = open('detail', { id })
      await request(p, async () => {
        const result = await api('detail', { id })
        if (d.panel !== p) return
        const b = merge(result.row)
        Object.assign(p, { result, b })
        if (b.status === 'active' && !data.readOnly && !taskFor(b))
          await projects.choose(b)
      })
    },
    get existing() {
      const b = d.panel?.b
      return b?.status === 'active' && !data.readOnly && taskFor(b)
    },
    get canFix() {
      return (
        d.panel?.b?.status === 'active' &&
        !data.readOnly &&
        !d.existing &&
        !active.value.length
      )
    },
    async batch() {
      const ids = [...selected]
      open('batch', { ids })
      await projects.choose(bug(ids[0]) || {})
    },
    async manage(id, kind) {
      const p = open(kind, { id, comment: '' })
      await request(p, async () => {
        const options = await api('bugOptions', { id, kind })
        if (d.panel !== p) return
        const b = merge(options.row),
          resolving = kind === 'resolve'
        const users = options.users.filter(
          ([key]) => resolving || key !== b.owner,
        )
        Object.assign(p, {
          b,
          options,
          users,
          assignedTo:
            (resolving || !b.owner) && users.some(([key]) => key === data.me)
              ? data.me
              : '',
          build:
            options.builds.find(([key]) => key === 'trunk')?.[0] ||
            options.builds[0]?.[0],
        })
      })
    },
    async showTask(uid) {
      const p = open('task', { uid })
      await request(p, async () => {
        const t = await api('task', { uid })
        if (d.panel !== p) return
        if (!t) throw Error('任务不存在')
        p.task = t
        if (t.phase === 'done') {
          const fresh = await api('detail', { id: t.id }).catch(() => null)
          if (fresh) p.live = merge(fresh.row).status
        }
      })
    },
    get retry() {
      const t = d.panel?.task
      return t && retryable(t) && latest.value.get(t.id)?.uid === t.uid
    },
    get direct() {
      const t = d.panel?.task
      return d.retry && t.phase === 'needs_verification' && !!t.diff && !t.sha
    },
    get taskHint() {
      const t = d.panel.task,
        liveStatus = d.panel.live,
        direct = d.direct
      if (t.archived && t.phase !== 'done') return ''
      return (
        {
          running: 'Codex 正在分析代码、修复并运行测试…',
          partial:
            '只有部分仓库提交成功，禅道未回写。请核对已提交的代码和剩余工作区。',
          committed: data.demo
            ? '模拟提交完成，禅道状态保持不变。'
            : '已在本地提交，尚未验证。未推送，禅道状态和指派人保持不变。',
          review:
            '请核对测试结果及全部差异。确认后将' +
            (data.demo
              ? '模拟提交并解决。'
              : '本地提交、标记已解决并指派给 ' + data.me + '。'),
          done:
            '上次修复已完成。当前禅道状态为' +
            (liveStatus === 'active'
              ? '已重新激活'
              : labels[liveStatus] || '待确认，请刷新'),
          canceled: data.demo ? '已取消演示' : '未提交，代码改动保留在本地。',
          needs_info: '请按报告补充说明或图片。',
          needs_verification: direct
            ? '可补充验证条件并重新验证，或核对差异后仅提交到本地，不推送、不更新禅道。'
            : '可补充测试命令或环境信息后重新验证。当前没有可提交的差异。',
          failed: t.sha
            ? '已提交代码，重试只回写禅道。'
            : '可补充线索后重试。系统会核对工作区后继续。',
          queued: '按加入顺序等待执行。',
        }[t.phase] || ''
      )
    },
    async queue(action, uid) {
      await api(action, { uid })
      if (d.panel?.uid === uid && uid) d.close()
      await poll(true)
    },
    submit(action) {
      const p = d.panel
      return request(p, async () => {
        if (action === 'changeBug') {
          const row = await api(action, {
            id: p.id,
            kind: p.kind,
            stamp: p.options.stamp,
            status: p.b.status,
            assignedTo: p.assignedTo,
            resolvedBuild: p.kind === 'resolve' ? p.build : undefined,
            comment: p.comment,
          })
          if (p.kind === 'resolve') selected.delete(p.id)
          merge(row)
          d.close()
          ElMessage.success(p.kind === 'resolve' ? '工单已解决' : '指派已更新')
          return
        }
        if (action === 'enqueue') {
          await api(action, {
            ids: p.ids,
            targets: projects.selection(),
            ai: {
              model: (p.aiModel || '').trim(),
              reasoning: p.aiReasoning || '',
            },
          })
          selected.clear()
          d.close()
          tab.value = 'jobs'
        } else {
          if (action === 'commitLocal') {
            const names =
              p.task.targets
                ?.map((x) => x.name + ' / ' + x.branch)
                .join('、') || p.task.repoName + ' / ' + p.task.branch
            await ElMessageBox.confirm(
              '确认跳过验证，' +
                (data.demo ? '模拟提交' : '本地提交到 ' + names) +
                '？仅提交上方差异，不推送、不修改禅道。补充信息仅用于重新验证。',
              '直接提交代码',
              {
                type: 'warning',
                confirmButtonText: '确认提交',
                cancelButtonText: '取消',
              },
            )
          }
          const payload =
            action === 'start'
              ? {
                  id: p.id,
                  targets: projects.selection(),
                  stamp: p.result.stamp,
                  ai: {
                    model: (p.aiModel || '').trim(),
                    reasoning: p.aiReasoning || '',
                  },
                }
              : { uid: p.uid }
          if (action === 'start' || action === 'retry')
            payload.context = await context(p)
          const next = await api(action, payload)
          if (d.panel === p) await d.showTask(next.uid || p.uid)
        }
        await poll(true)
      })
    },
    upload(file) {
      const p = d.panel
      if (!p) return
      const raw = file.raw
      const issue = !['image/png', 'image/jpeg', 'image/webp'].includes(
        raw.type,
      )
        ? '仅支持 PNG、JPEG 和 WebP 图片'
        : p.files.length >= limits.images
          ? '最多添加 5 张图片'
          : p.files.reduce((n, f) => n + f.raw.size, raw.size) > limits.bytes
            ? '图片总大小不能超过 12 MB'
            : ''
      if (issue) return ElMessage.warning(issue)
      const entry = reactive({
        raw,
        uid: file.uid,
        url: '',
        loading: read(raw),
      })
      p.files.push(entry)
      entry.loading
        .then((url) => (entry.url = url))
        .catch(() => {
          const i = p.files.indexOf(entry)
          if (i >= 0) p.files.splice(i, 1)
          ElMessage.error('图片预览失败')
        })
    },
    addFiles(event) {
      const files = event.clipboardData?.files || event.dataTransfer?.files
      if (!files?.length) return
      event.preventDefault()
      for (const raw of files) d.upload({ raw })
    },
  })
  return d
}
