import { reactive, computed } from 'vue'
import { ElMessage } from 'element-plus'
import { api } from './ui/client.js'

export const REASONING_OPTIONS = [
  { value: '', label: '默认' },
  { value: 'low', label: '低 (low)' },
  { value: 'medium', label: '中 (medium)' },
  { value: 'high', label: '高 (high)' },
  { value: 'xhigh', label: '极高 (xhigh)' },
]

export function useSettings() {
  const s = reactive({
    section: 'ai',
    loading: false,
    saving: false,
    newModel: '',
    currentVersion: '',
    reasoningOptions: REASONING_OPTIONS,
    ai: {
      provider: 'codex',
      model: '',
      reasoning: '',
      path: '',
      extraArgs: '',
      modelsByProvider: {},
    },
    providers: [],
    draft: {
      currentVersion: '',
      ai: {
        provider: 'codex',
        model: '',
        reasoning: '',
        path: '',
        extraArgs: '',
        modelsByProvider: {},
      },
    },
    async load() {
      s.loading = true
      try {
        const res = await api('getSettings')
        s.currentVersion = res.currentVersion || ''
        Object.assign(s.ai, {
          provider: 'codex',
          model: '',
          reasoning: '',
          path: '',
          extraArgs: '',
          modelsByProvider: {},
          ...(res.ai || {}),
        })
        s.providers = res.providers || []
        s.draft.currentVersion = s.currentVersion
        s.draft.ai = {
          ...s.ai,
          modelsByProvider: { ...(s.ai.modelsByProvider || {}) },
        }
      } catch {
        // Ignore on initial background load.
      } finally {
        s.loading = false
      }
    },
    modelsFor(providerId) {
      const id = providerId || s.draft.ai.provider
      const override = s.draft.ai.modelsByProvider?.[id]
      if (Array.isArray(override)) return override
      const saved = s.ai.modelsByProvider?.[id]
      if (Array.isArray(saved)) return saved
      return s.providers.find((p) => p.id === id)?.models || []
    },
    currentModels() {
      return s.modelsFor(s.draft.ai.provider)
    },
    savedProvider() {
      return (
        s.providers.find((p) => p.id === s.ai.provider) ||
        s.providers[0] ||
        null
      )
    },
    selectProvider(providerId) {
      if (s.draft.ai.provider === providerId) return
      s.draft.ai.provider = providerId
      s.newModel = ''
      const list = s.currentModels()
      if (!list.includes(s.draft.ai.model)) {
        s.draft.ai.model = ''
      }
      s.draft.ai.path = providerId === s.ai.provider ? s.ai.path : ''
      s.draft.ai.reasoning = providerId === s.ai.provider ? s.ai.reasoning : ''
    },
    addModel() {
      const name = s.newModel.trim()
      if (!name) return
      const id = s.draft.ai.provider
      const list = [...s.currentModels()]
      if (!list.includes(name)) list.push(name)
      s.draft.ai.modelsByProvider = {
        ...s.draft.ai.modelsByProvider,
        [id]: list,
      }
      s.draft.ai.model = name
      s.newModel = ''
      ElMessage.success(`已添加模型 ${name}，记得点击保存`)
    },
    removeModel(name) {
      const id = s.draft.ai.provider
      const list = s.currentModels().filter((m) => m !== name)
      s.draft.ai.modelsByProvider = {
        ...s.draft.ai.modelsByProvider,
        [id]: list,
      }
      if (s.draft.ai.model === name) s.draft.ai.model = ''
    },
    async save() {
      s.saving = true
      try {
        const res = await api('saveSettings', {
          currentVersion: s.draft.currentVersion.trim(),
          ai: {
            provider: s.draft.ai.provider,
            model: (s.draft.ai.model || '').trim(),
            reasoning: s.draft.ai.reasoning || '',
            path: (s.draft.ai.path || '').trim(),
            extraArgs: (s.draft.ai.extraArgs || '').trim(),
            modelsByProvider: s.draft.ai.modelsByProvider,
          },
        })
        s.currentVersion = res.currentVersion || ''
        Object.assign(s.ai, {
          reasoning: '',
          modelsByProvider: {},
          ...(res.ai || {}),
        })
        s.providers = res.providers || []
        s.draft.currentVersion = s.currentVersion
        s.draft.ai = {
          ...s.ai,
          modelsByProvider: { ...(s.ai.modelsByProvider || {}) },
        }
        ElMessage.success('配置已保存')
      } finally {
        s.saving = false
      }
    },
  })

  const activeProvider = computed(
    () =>
      s.providers.find((p) => p.id === s.draft.ai.provider) ||
      s.providers[0] ||
      null,
  )

  return { settings: s, activeProvider }
}
