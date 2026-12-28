import {
  ElCard,
  ElResult,
  ElSegmented,
  ElForm,
  ElFormItem,
  ElInput,
  ElButton,
  ElAlert,
} from 'element-plus'
import { render as signedOut } from './ui/SignedOut.vue.html'
import { createApp, nextTick } from 'vue'
import { render } from './ui/Login.vue.html'
import { origin as defaultOrigin } from './shared.js'
if (document.getElementById('signedOut')) {
  createApp({ render: signedOut, components: { ElResult, ElCard } }).mount(
    '#signedOut',
  )
} else {
  const key = location.hash.slice(1) || sessionStorage.keyZ
  history.replaceState(null, '', '/')
  if (key) sessionStorage.keyZ = key
  createApp({
    render,
    components: {
      ElCard,
      ElSegmented,
      ElForm,
      ElFormItem,
      ElInput,
      ElButton,
      ElAlert,
    },
    data: () => ({
      origin: defaultOrigin,
      account: '',
      secret: '',
      message: '',
      pending: false,
      token: false,
    }),
    computed: {
      host() {
        try {
          return new URL(this.origin.trim()).host
        } catch {
          return this.origin.trim() || '未配置'
        }
      },
    },
    async mounted() {
      if (!key) return
      try {
        const res = await fetch('/api', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-ZBug': key },
          body: JSON.stringify({ action: 'config' }),
        })
        if (res.ok) {
          const cfg = await res.json()
          if (cfg?.origin) this.origin = cfg.origin
        }
      } catch {
        // Fallback to defaultOrigin.
      }
    },
    methods: {
      async switchMode(token) {
        this.token = token
        this.secret = this.message = ''
        await nextTick()
        document.getElementById(token ? 'secret' : 'username').focus()
      },
      async submit() {
        if (this.pending) return
        const serverOrigin = this.origin.trim()
        if (!serverOrigin) {
          this.message = '请输入禅道地址'
          return
        }
        try {
          const parsed = new URL(serverOrigin)
          if (!['http:', 'https:'].includes(parsed.protocol)) {
            this.message = '禅道地址仅支持 http:// 或 https://'
            return
          }
        } catch {
          this.message = '禅道地址格式无效，请输入完整 http:// 或 https:// 地址'
          return
        }
        if (!this.token && !this.account.trim()) {
          this.message = '请输入禅道账号'
          return
        }
        const body = JSON.stringify({
          action: 'login',
          origin: serverOrigin,
          account: this.token ? '' : this.account.trim(),
          secret: this.token ? this.secret.trim() : this.secret,
        })
        this.pending = true
        this.secret = this.message = ''
        try {
          const res = await fetch('/api', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'X-ZBug': key },
            body,
          })
          if (res.status === 403)
            throw Error('登录链接已失效，请重新打开应用。')
          const result = await res.json()
          if (!res.ok || !result.key) throw Error(result.error || '登录失败')
          sessionStorage.keyZ = result.key
          location.reload()
        } catch (err) {
          this.message = err.message
          this.pending = false
          await nextTick()
          document.getElementById('secret').focus()
        }
      },
    },
  }).mount('#login')
}
