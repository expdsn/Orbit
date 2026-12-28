import { check } from './api.js'

import { imageType } from './io.js'
import { limits } from './shared.js'
export function validateContext(input = {}) {
  check(
    input && typeof input === 'object' && !Array.isArray(input),
    '补充信息格式错误',
  )
  const { note = '', images = [] } = input
  check(
    typeof note === 'string' && note.length <= limits.note,
    '补充说明最多 8000 个字符',
  )
  check(
    Array.isArray(images) && images.length <= limits.images,
    '最多添加 5 张图片',
  )
  let bytes = 0
  const files = images.map((src) => {
    check(typeof src === 'string', '图片格式错误')
    const match = /^data:image\/(png|jpeg|webp);base64,/.exec(src)
    check(match, '仅支持 PNG、JPEG 和 WebP 图片')
    const type = match[1]
    const body = src.slice(match[0].length)
    const buffer = Buffer.from(body, 'base64')
    bytes += buffer.length
    check(bytes <= limits.bytes, '图片总大小不能超过 12 MB')
    check(
      buffer.length > 12 &&
        imageType(buffer) === type &&
        buffer.toString('base64') === body,
      '图片内容或格式有误，请重新添加',
    )
    return { type, buffer }
  })
  return { note: note.trim(), files }
}
