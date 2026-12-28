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
import { origin } from './shared.js'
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
      host: new URL(origin).host,
      account: '',
      secret: '',
      message: '',
      pending: false,
      token: false,
    }),
    methods: {
      async switchMode(token) {
        this.token = token
        this.secret = this.message = ''
        await nextTick()
        document.getElementById(token ? 'secret' : 'username').focus()
      },
      async submit() {
        if (this.pending) return
        if (!this.token && !this.account.trim()) {
          this.message = '请输入禅道账号'
          return
        }
        const body = JSON.stringify({
          action: 'login',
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
            throw Error('登录链接已失效，请重新运行 zbug web。')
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
