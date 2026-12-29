import { reactive } from 'vue'
import { ElMessageBox, ElMessage } from 'element-plus'
import { api } from './ui/client.js'
import { scopeKey } from './shared.js'
export function useProjects() {
  let version = 0,
    scan = 0
  const p = reactive({
    open: false,
    browser: false,
    items: [],
    preferred: '',
    ids: [],
    targets: [],
    checking: false,
    issue: '',
    saving: false,
    path: '',
    name: '',
    folder: null,
    places: [],
    address: '',
    reading: false,
    folderError: '',
    async loadList() {
      p.path = p.name = ''
      Object.assign(p, await api('repos'))
    },
    async settings() {
      p.open = true
      p.items = []
      await p.loadList()
    },
    async change(action, item) {
      const params = item
        ? { repoId: item.id, path: item.path }
        : { path: p.path.trim(), name: p.name.trim() }
      if (action === 'renameRepo') {
        const result = await ElMessageBox.prompt('项目名称', '改名', {
          inputValue: item.name,
          inputValidator: (v) => !!v?.trim() && v.trim().length <= 64,
          inputErrorMessage: '请输入 1 到 64 个字符',
        })
        params.name = result.value.trim()
      }
      if (action === 'removeRepo')
        await ElMessageBox.confirm(
          '从配置中移除「' + item.name + '」？本地文件会保留。',
          '移除项目',
          { type: 'warning' },
        )
      p.saving = true
      try {
        Object.assign(p, await api(action, params))
        if (action === 'addRepo') p.path = p.name = ''
        ElMessage.success('配置已更新')
      } finally {
        p.saving = false
      }
    },
    async choose(b) {
      const id = ++version
      p.ids = []
      p.targets = []
      p.issue = ''
      p.checking = true
      try {
        const config = await api('repos')
        if (id !== version) return
        Object.assign(p, config)
        const ids = [config.recent[scopeKey(b)]]
          .flat()
          .filter((k) => config.items.some((r) => r.id === k))
        if (!ids.length && config.preferred) ids.push(config.preferred)
        p.ids = ids
        await p.inspect(ids)
      } catch (e) {
        if (id === version) {
          p.issue = e.message
          p.checking = false
        }
      }
    },
    async inspect(ids) {
      const id = ++version
      p.targets = []
      p.issue = ''
      p.checking = true
      try {
        const targets = await Promise.all(
          ids.map((repoId) => api('inspectRepo', { repoId })),
        )
        if (id === version) p.targets = targets
      } catch (e) {
        if (id === version) p.issue = e.message
      } finally {
        if (id === version) p.checking = false
      }
    },
    selection() {
      if (!p.targets.length || p.checking)
        throw Error('请选择可用项目，等待读取分支')
      return p.targets.map(({ id, branch }) => ({ repoId: id, branch }))
    },
    async browse() {
      p.browser = true
      p.load(p.path.trim() || p.folder?.path || '')
      p.places = await api('folderShortcuts')
    },
    async load(path) {
      const n = ++scan
      p.address = path
      p.reading = true
      p.folderError = ''
      p.folder = null
      const timer = setTimeout(() => {
        if (scan === n) {
          scan++
          p.reading = false
          p.folderError = '读取超时，请选择其他目录。'
        }
      }, 12000)
      try {
        const folder = await api('browseFolders', { path })
        if (n === scan) {
          p.address = folder.path
          p.folder = folder
        }
      } catch (e) {
        if (n === scan) p.folderError = e.message
      } finally {
        clearTimeout(timer)
        if (n === scan) p.reading = false
      }
    },
    editPath() {
      scan++
      p.reading = false
      p.folder = null
    },
    useFolder() {
      p.path = p.folder.path
      p.browser = false
    },
  })
  return p
}
