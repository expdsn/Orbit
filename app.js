import { createApp, reactive, computed, watch, ref, inject, h } from 'vue'
import {
  ElMessage,
  ElMessageBox,
  ElNotification,
  ElAlert,
  ElAvatar,
  ElBadge,
  ElButton,
  ElCard,
  ElCheckbox,
  ElCol,
  ElContainer,
  ElDialog,
  ElDivider,
  ElDropdown,
  ElDropdownItem,
  ElDropdownMenu,
  ElEmpty,
  ElForm,
  ElFormItem,
  ElIcon,
  ElImage,
  ElInput,
  ElLink,
  ElMenu,
  ElMenuItem,
  ElOption,
  ElPagination,
  ElRow,
  ElScrollbar,
  ElSelect,
  ElSkeleton,
  ElSpace,
  ElStatistic,
  ElTable,
  ElTableColumn,
  ElTabs,
  ElTabPane,
  ElTag,
  ElUpload,
} from 'element-plus'
import { provideGlobalConfig } from 'element-plus/es/components/config-provider/index.mjs'
import {
  useNow,
  useMediaQuery,
  useTimeoutPoll,
  useIntervalFn,
  useEventListener,
} from '@vueuse/core'
import zhCN from 'element-plus/es/locale/lang/zh-cn.mjs'
import {
  Search,
  Refresh,
  FolderOpened,
  Collection,
  Clock,
  Warning,
  SuccessFilled,
  Tools,
  Picture,
  Folder,
  ArrowUp,
  Plus,
  SwitchButton,
  Setting,
} from '@element-plus/icons-vue'
import { api, labels, exitPage } from './ui/client.js'
import {
  busy,
  retryable,
  origin as defaultOrigin,
  limits,
  isLegacyVersionBug,
} from './shared.js'
import { useProjects } from './repo-ui.js'
import { useSettings } from './settings-ui.js'
import { useDialogs } from './ui/dialogs.js'
import { render } from './ui/Board.vue.html'
import { render as BugTable } from './ui/BugTable.vue.html'
import { render as RepairHistory } from './ui/RepairHistory.vue.html'
import { render as WorkDialog } from './ui/WorkDialog.vue.html'
import { render as ProjectSettings } from './ui/ProjectSettings.vue.html'
import { render as SettingsView } from './ui/SettingsView.vue.html'
import { render as Supplement } from './ui/Supplement.vue.html'
import { render as ProjectSelect } from './ui/ProjectSelect.vue.html'
import { render as TicketLink } from './ui/TicketLink.vue.html'
import { render as BugActions } from './ui/BugActions.vue.html'
import { render as BugStatus } from './ui/BugStatus.vue.html'

const empty = () => ({
  query: '',
  projects: [],
  product: '',
  severity: '',
  status: '',
  mine: false,
  metric: 0,
  sort: 0,
})
const f = reactive(empty())
const data = reactive({ bugs: [], projects: [], products: [], readOnly: true })
const tasks = ref([]),
  selected = reactive(new Set()),
  page = ref(1),
  tab = ref('bugs'),
  loading = ref(false),
  notice = ref('')
const bugs = computed(() => new Map(data.bugs.map((b) => [b.id, b])))
const bug = (id) => bugs.value.get(id)
function merge(row) {
  const old = bug(row.id)
  if (old) Object.assign(old, row)
  else data.bugs.unshift(row)
  return row
}
const latest = computed(
  () => new Map([...tasks.value].reverse().map((t) => [t.id, t])),
)
function taskFor(b) {
  const t = latest.value.get(b.id)
  return t && (busy(t) || (retryable(t) && (b.status === 'active' || t.sha)))
    ? t
    : null
}
const selectable = (b) => !data.readOnly && b.status === 'active' && !taskFor(b)
const active = computed(() => tasks.value.filter(busy))
const waiting = computed(() =>
  tasks.value
    .filter((t) => t.phase === 'queued')
    .sort((a, b) => a.position - b.position),
)
const groups = computed(() =>
  [
    ['当前任务', active.value.filter((t) => t.phase !== 'queued')],
    ['等待修复', waiting.value],
    ['修复历史', tasks.value.filter((t) => !busy(t))],
  ].filter((g) => g[1].length),
)
const tone = (k) =>
  ['failed', 'partial'].includes(k)
    ? 'danger'
    : ['review', 'needs_info', 'needs_verification'].includes(k)
      ? 'warning'
      : ['done', 'resolved', 'committed'].includes(k)
        ? 'success'
        : ['removed', 'canceled', 'interrupted'].includes(k)
          ? 'info'
          : 'primary'
const levels = ['未分级', 'S1 致命', 'S2 严重', 'S3 一般', 'S4 轻微']
const levelTypes = ['info', 'danger', 'warning', 'primary', 'info']
const { settings, activeProvider } = useSettings()
const filters = [
  () => true,
  (b) => b.status === 'active',
  (b) =>
    b.status === 'active' &&
    ['1', '2'].includes(b.severity) &&
    !isLegacyVersionBug(b.title, settings.currentVersion || data.currentVersion),
  (b) => b.status === 'resolved',
]

const metrics = computed(() => {
  const mine = data.bugs.filter((b) => b.owner === data.me)
  return ['指派给我', '激活中', '致命 / 严重（激活）', '已解决'].map(
    (name, i) => ({
      name,
      value: mine.filter(filters[i]).length,
      icon: ['Collection', 'Clock', 'Warning', 'SuccessFilled'][i],
    }),
  )
})
const filtered = computed(() => {
  const q = f.query.trim().toLowerCase().replace(/^#/, '')
  const list = data.bugs.filter(
    (b) =>
      filters[f.metric](b) &&
      (!f.mine || b.owner === data.me) &&
      (!f.projects.length || f.projects.includes(b.project)) &&
      (!f.product || f.product === b.product) &&
      (!f.severity || f.severity === b.severity) &&
      (!f.status ||
        (f.status === 'confirmed'
          ? b.status === 'active' && b.confirmed
          : f.status === b.status)) &&
      (b.id.includes(q) || b.title.toLowerCase().includes(q)),
  )
  return f.sort
    ? list.sort(
        (a, b) =>
          f.sort * ((Number(a.severity) || 9) - (Number(b.severity) || 9)),
      )
    : list
})
watch(f, () => (page.value = 1))
const rows = computed(() =>
  filtered.value.slice((page.value - 1) * 10, page.value * 10),
)
const eligible = computed(() => rows.value.filter(selectable))
const picked = computed(
  () => eligible.value.filter((b) => selected.has(b.id)).length,
)
function pick(id, on) {
  if (on) selected.add(id)
  else selected.delete(id)
}
const table = ref()
let seenAssigned = null
const unreadAssigned = reactive(new Set())
function acknowledgeAssigned(id) {
  if (id) unreadAssigned.delete(id)
  else unreadAssigned.clear()
}
watch(
  () => unreadAssigned.size,
  (count) => {
    document.title = count ? `(${count}) Orbit` : 'Orbit'
  },
)
function openAssignedTicket(id) {
  acknowledgeAssigned(id)
  tab.value = 'bugs'
  api('focusWindow').catch(() => {})
  window.focus()
  dialogs.detail(id)
}
async function ensureWebNotificationPermission() {
  if (
    typeof Notification !== 'undefined' &&
    Notification.permission === 'default'
  ) {
    try {
      await Notification.requestPermission()
    } catch {}
  }
}
async function notifyNewAssigned(incoming) {
  const preview = incoming
    .slice(0, 3)
    .map((b) => `#${b.id} ${b.title}`)
    .join('\n')
  const suffix = incoming.length > 3 ? `\n等共 ${incoming.length} 单` : ''
  const sysTitle =
    incoming.length === 1
      ? `收到新指派 Bug #${incoming[0].id}`
      : `收到 ${incoming.length} 条新指派的 Bug`
  const sysBody = preview + suffix

  // 1) 应用内带「去处理」按钮的持久提醒（最多展开前 3 条，超出附汇总入口）
  const shown = incoming.slice(0, 3)
  for (const item of shown) {
    let instance
    instance = ElNotification({
      title: `新指派问题单 #${item.id}`,
      type: 'warning',
      duration: 0,
      message: h('div', { class: 'notifyBody' }, [
        h('div', { class: 'notifyTitle' }, item.title),
        h('div', { class: 'notifyActions' }, [
          h(
            ElButton,
            {
              type: 'primary',
              size: 'small',
              onClick: (e) => {
                e.stopPropagation()
                instance?.close()
                openAssignedTicket(item.id)
              },
            },
            () => '去处理',
          ),
        ]),
      ]),
    })
  }
  if (incoming.length > 3) {
    let summaryNote
    summaryNote = ElNotification({
      title: `还有 ${incoming.length - 3} 条新指派的 Bug`,
      type: 'info',
      duration: 0,
      message: h('div', { class: 'notifyBody' }, [
        h('div', { class: 'notifyTitle' }, `本次共收到 ${incoming.length} 条新指派问题单`),
        h('div', { class: 'notifyActions' }, [
          h(
            ElButton,
            {
              type: 'primary',
              size: 'small',
              onClick: (e) => {
                e.stopPropagation()
                summaryNote?.close()
                tab.value = 'bugs'
                reset(0)
              },
            },
            () => '查看全部',
          ),
        ]),
      ]),
    })
  }

  // 2) 发送系统级通知：桌面端优先由 Tauri 原生通知发送，浏览器模式走 Web Notification API
  let nativeSent = false
  try {
    const res = await api('notify', { title: sysTitle, body: sysBody })
    nativeSent = !!res?.native
  } catch {}

  if (!nativeSent && typeof Notification !== 'undefined') {
    if (Notification.permission === 'default') {
      await ensureWebNotificationPermission()
    }
    if (Notification.permission === 'granted') {
      try {
        const n = new Notification(sysTitle, {
          body: sysBody,
          icon: '/icon.svg',
          tag: 'orbit-assigned-' + incoming[0].id,
        })
        n.onclick = () => {
          n.close()
          openAssignedTicket(incoming[0].id)
        }
      } catch {}
    }
  }
}
function detectNewAssigned(bugs) {
  if (!data.me) return
  const mine = bugs.filter((b) => b.owner === data.me)
  const mineIds = new Set(mine.map((b) => b.id))
  for (const id of [...unreadAssigned]) {
    if (!mineIds.has(id)) unreadAssigned.delete(id)
  }
  if (seenAssigned === null) {
    seenAssigned = mineIds
    return
  }
  const incoming = mine.filter((b) => !seenAssigned.has(b.id))
  for (const id of mineIds) seenAssigned.add(id)
  if (incoming.length) {
    for (const b of incoming) unreadAssigned.add(b.id)
    notifyNewAssigned(incoming)
  }
}
function openSettings(section = 'ai') {
  tab.value = 'settings'
  settings.section = section
  settings.load()
  if (!data.readOnly) projects.loadList()
}
function openTicket(id) {
  if (data.demo) return
  return api('openTicket', { id: String(id) })
}
function reset(metric = null) {
  table.value?.clearSort()
  Object.assign(f, empty(), { metric: metric ?? 0, mine: metric !== null })
  page.value = 1
  if (metric === 0) acknowledgeAssigned()
}
function apply(result, final = false) {
  for (const b of result.bugs)
    if (b.status === 'confirmed') {
      b.status = 'active'
      b.confirmed = true
    }
  Object.assign(data, result)
  if (final) detectNewAssigned(data.bugs)
}
let refreshing = false
async function refresh(force = true, { silent = false } = {}) {
  if (refreshing || loading.value) return
  refreshing = true
  if (!silent) {
    loading.value = true
    notice.value = ''
  }
  let finished = false
  const progress =
    silent || data.bugs.length
      ? null
      : useTimeoutPoll(async () => {
          try {
            const partial = await api('progress')
            if (!finished && partial?.bugs.length) apply(partial, false)
          } catch {
            /* The list request reports sync failures. */
          }
        }, 1000)
  try {
    apply(await api('list', { force }), true)
    for (const id of selected)
      if (!bug(id) || !selectable(bug(id))) selected.delete(id)
  } catch (e) {
    if (!silent) notice.value = e.message
  } finally {
    finished = true
    refreshing = false
    progress?.pause()
    if (!silent) loading.value = false
  }
}
const projects = useProjects()
const dialogs = useDialogs({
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
})
let request = 0
async function poll(force = false) {
  const seq = ++request
  const next = await api('tasks')
  if (seq !== request) return
  const previous = latest.value
  const changed = next
    .filter(
      (t) =>
        previous.get(t.id)?.uid !== t.uid ||
        previous.get(t.id)?.phase !== t.phase,
    )
    .filter((t) => !t.archived)
  tasks.value = next
  for (const id of selected)
    if (bug(id) && !selectable(bug(id))) selected.delete(id)
  const current = dialogs.panel
  if (
    current?.kind === 'task' &&
    !current.pending &&
    next.some(
      (t) =>
        t.uid === current.uid && (force || current.task?.phase !== t.phase),
    )
  )
    await dialogs.showTask(current.uid)
  for (const t of changed)
    if (
      t.phase === 'done' &&
      previous.get(t.id)?.uid === t.uid &&
      current?.uid !== t.uid
    ) {
      try {
        merge((await api('detail', { id: t.id })).row)
      } catch {}
    }
}
async function logout() {
  const note = data.demo
    ? '仅退出本次演示。'
    : data.fromEnv
      ? '环境变量中的 Token 会保留。'
      : '本机保存的当前账号凭据将被清除。'
  await ElMessageBox.confirm(
    note +
      '未执行的队列将清空，未确认的修复不会提交。本地改动会保留，已确认的提交与回写仍会继续。',
    '退出登录？',
    {
      type: 'warning',
      confirmButtonText: '确认退出',
      cancelButtonText: '取消',
    },
  )
  const { loginKey } = await api('logout')
  try {
    localStorage.setItem('zbug.logout', String(Date.now()))
  } finally {
    exitPage(loginKey)
  }
}
function search() {
  const id = f.query.trim().replace(/^#/, '')
  if (/^\d+$/.test(id)) {
    reset()
    f.query = id
    dialogs.detail(id)
  }
}
const compact = useMediaQuery('(max-width: 760px)')
const now = useNow({ interval: 10000 })
const greeting = computed(() => {
  const hour = now.value.getHours()
  const salutation = hour < 5 ? '凌晨好'
    : hour < 9 ? '早上好'
    : hour < 12 ? '上午好'
    : hour < 14 ? '中午好'
    : hour < 18 ? '下午好'
    : '晚上好'
  const name = data.displayName || data.me
  return name ? salutation + '，' + name : salutation
})
const store = {
  greeting,
  compact,
  data,
  f,
  tab,
  loading,
  notice,
  metrics,
  reset,
  openSettings,
  openTicket,
  unreadAssigned,
  acknowledgeAssigned,
  search,
  refresh,
  logout,
  labels,
  levels,
  levelTypes,
  tone,
  active,
  waiting,
  groups,
  rows,
  eligible,
  page,
  filtered,
  table,
  picked,
  selected,
  pick,
  bug,
  taskFor,
  selectable,
  busy,
  limits,
  origin: computed(() => data.origin || defaultOrigin),
  projects,
  settings,
  activeProvider,
  dialogs,
}
const app = createApp({
  render,
  setup() {
    useEventListener(window, 'focus', syncIfStale)
    useEventListener(document, 'visibilitychange', syncIfStale)
    useEventListener(window, 'pointerdown', ensureWebNotificationPermission, {
      once: true,
    })
    useIntervalFn(autoSync, 60000)
    const { resume } = useTimeoutPoll(monitor, 1800, { immediate: false })
    monitor().then(resume)
    settings.load()
    refresh(false)
    return store
  },
})
provideGlobalConfig({ locale: zhCN }, app, true)
for (const [name, component] of Object.entries({
  ElAlert,
  ElAvatar,
  ElBadge,
  ElButton,
  ElCard,
  ElCheckbox,
  ElCol,
  ElContainer,
  ElDialog,
  ElDivider,
  ElDropdown,
  ElDropdownItem,
  ElDropdownMenu,
  ElEmpty,
  ElForm,
  ElFormItem,
  ElIcon,
  ElImage,
  ElInput,
  ElLink,
  ElMenu,
  ElMenuItem,
  ElOption,
  ElPagination,
  ElRow,
  ElScrollbar,
  ElSelect,
  ElSkeleton,
  ElSpace,
  ElStatistic,
  ElTable,
  ElTableColumn,
  ElTabs,
  ElTabPane,
  ElTag,
  ElUpload,
  Search,
  Refresh,
  FolderOpened,
  Collection,
  Clock,
  Warning,
  SuccessFilled,
  Tools,
  Picture,
  Folder,
  ArrowUp,
  Plus,
  SwitchButton,
  Setting,
}))
  app.component(name, component)
app.provide('store', store)
for (const [name, view] of Object.entries({
  BugTable,
  RepairHistory,
  WorkDialog,
  ProjectSettings,
  SettingsView,
  Supplement,
  ProjectSelect,
  TicketLink,
  BugActions,
  BugStatus,
})) {
  app.component(name, {
    render: view,
    props: { row: Object, ticketId: [String, Number], list: Boolean },
    setup: () => inject('store'),
  })
}
app.config.errorHandler = (err) => {
  if (!['cancel', 'close'].includes(err))
    ElMessage.error(err.message || String(err))
}
app.mount('#app')
function autoSync() {
  if (!data.synced || loading.value) return
  refresh(true, { silent: true })
}
function syncIfStale() {
  if (
    !document.hidden &&
    !dialogs.panel &&
    !projects.open &&
    data.synced &&
    Date.now() - data.synced > 55000
  )
    refresh(true, { silent: true })
}
async function monitor() {
  try {
    await poll()
  } catch (e) {
    notice.value = e.message
  }
}
