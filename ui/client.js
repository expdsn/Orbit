const key = location.hash.slice(1) || sessionStorage.keyZ
if (key) sessionStorage.keyZ = key
history.replaceState(null, '', '/')
let signedOut = false
export function exitPage(loginKey) {
  if (signedOut) return
  signedOut = true
  sessionStorage.removeItem('keyZ')
  document.body.hidden = true
  if (loginKey) {
    sessionStorage.keyZ = loginKey
    location.reload()
  } else location.replace('/signed-out')
}
window.addEventListener('storage', (e) => {
  if (e.key === 'zbug.logout') exitPage()
})
window.addEventListener('pageshow', (e) => {
  if (e.persisted) location.reload()
})
export async function api(action, params = {}) {
  if (signedOut) throw Error('已退出登录')
  const response = await fetch('/api', {
    method: 'POST',
    headers: { 'X-ZBug': key, 'Content-Type': 'application/json' },
    body: JSON.stringify({ action, ...params }),
  })
  if (response.status === 401) {
    exitPage((await response.json()).loginKey)
    throw Error('已退出登录')
  }
  if (response.status === 403) throw Error('链接无效，请从终端重新打开页面')
  const d = await response.json()
  if (!response.ok) throw Error(d.error)
  return d
}
export const labels = {
  active: '激活',
  confirmed: '已确认',
  delay: '延期',
  postponed: '暂缓处理',
  resolved: '已解决',
  queued: '排队中',
  removed: '已移出',
  interrupted: '会话已结束',
  checking: '检查中',
  running: '修复中',
  review: '待审查',
  committing: '提交中',
  committed: '已提交 · 待验证',
  partial: '部分提交',
  canceling: '取消中',
  done: '已完成',
  failed: '失败',
  needs_info: '待补充',
  needs_verification: '待验证',
  canceled: '已取消',
}
