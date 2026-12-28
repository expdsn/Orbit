import atomic from 'write-file-atomic'
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
export const saveJSON = (path, data) => {
  mkdirSync(dirname(path), { recursive: true })
  atomic.sync(path, JSON.stringify(data, null, 2))
}
export function imageType(buffer) {
  const hex = buffer.toString('hex', 0, 8)
  if (hex === '89504e470d0a1a0a') return 'png'
  if (hex.startsWith('ffd8ff')) return 'jpeg'
  if (hex.startsWith('52494646') && buffer.toString('ascii', 8, 12) === 'WEBP')
    return 'webp'
  return null
}
