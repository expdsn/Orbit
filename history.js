import { busy } from './shared.js'
import { saveJSON } from './io.js'
import { mkdirSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
export function history(root, account) {
  const dir = join(
    root,
    'zbug',
    'history',
    createHash('sha256').update(account).digest('hex'),
  )
  mkdirSync(dir, { recursive: true })
  function save(t) {
    try {
      const file = join(dir, t.uid + '.json')
      const { diff, ...record } = t
      saveJSON(file, record)
    } catch (err) {
      t.historyError = '历史记录保存失败 ' + err.code
      console.warn(t.historyError)
    }
  }
  const records = []
  for (const file of readdirSync(dir)) {
    if (!/^[a-f0-9-]+\.json$/.test(file)) continue
    try {
      const t = JSON.parse(readFileSync(join(dir, file), 'utf8'))
      if (file !== t.uid + '.json' || !/^\d+$/.test(t.id)) continue
      if (busy(t)) t.phase = 'interrupted'
      records.push({ ...t, archived: true })
    } catch {
      console.warn('无法读取历史任务', file)
    }
  }
  return { save, records: records.sort((a, b) => b.time - a.time) }
}
