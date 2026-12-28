import { load as parseHTML } from 'cheerio'
import pLimit from 'p-limit'
import { imageType } from './io.js'
import { limits } from './shared.js'
export async function materials(b, base, token, request = fetch) {
  const refs = new Map()
  function add(id) {
    if (!/^[1-9]\d*$/.test(id)) return '[图片地址不支持]'
    if (!refs.has(id)) refs.set(id, refs.size + 1)
    return ' [图' + refs.get(id) + '] '
  }
  function parse(html) {
    const $ = parseHTML(String(html || ''), null, false)
    $('script,style,template').remove()
    $('img').each((_, node) => {
      let label = '[图片地址不支持]'
      try {
        const root = new URL(base).origin
        const u = new URL($(node).attr('src') || '', root)
        const q = u.searchParams
        if (u.origin === root && q.get('m') === 'file' && q.get('f') === 'read')
          label = add(q.get('fileID'))
      } catch {}
      $(node).replaceWith(label)
    })
    $('br').replaceWith('\n')
    $('p,div,li,tr,h1,h2,h3,h4,h5,h6').append('\n')
    $('td,th').append(' ')
    return $.root()
      .text()
      .split('\n')
      .map((line) => line.replace(/\s+/g, ' ').trim())
      .filter(Boolean)
      .join('\n')
  }
  const lines = [parse(b.steps)]
  for (const a of Object.values(b.actions || {})) {
    const text = parse(a.comment)
    if (text) lines.push('评论 ' + (a.date || '') + '\n' + text)
  }
  for (const [key, f] of Object.entries(b.files || {})) {
    const id = String(f.id || key)
    if (!refs.has(id))
      lines.push(
        '附件 ' +
          (f.title || f.name || id) +
          (/\b(png|jpe?g|webp)$/i.test(f.extension || f.title || '')
            ? add(id)
            : ''),
      )
  }
  let budget = 24 * 1024 * 1024

  async function load(id) {
    if (refs.get(id) > 16 || budget <= 0) return null
    try {
      const r = await request(base + '/files/' + id, {
        headers: { Token: token },
        redirect: 'error',
        signal: AbortSignal.timeout(10000),
      })
      if (!r.ok) return null
      const chunks = []
      for await (const chunk of r.body) {
        budget -= chunk.length
        if (budget < 0) return null
        chunks.push(chunk)
      }
      const buffer = Buffer.concat(chunks),
        type = imageType(buffer)
      return type ? { type, buffer } : null
    } catch {
      return null
    }
  }
  const images = await pLimit(limits.parallel).map(refs.keys(), load)
  return { steps: lines.filter(Boolean).join('\n\n'), images }
}
