import { test } from 'node:test'
import assert from 'node:assert/strict'
import { materials } from './materials.js'
test('正文、评论和附件去重，只从禅道文件接口读取图片', async () => {
  const base = 'https://example.invalid/api.php/v1',
    calls = []
  const m = await materials(
    {
      steps:
        '<p>A&amp;B<img src="/index.php?m=file&amp;f=read&amp;fileID=1"></p><img src="https://other.invalid/x">',
      actions: [
        { comment: '补充<img src="/index.php?m=file&f=read&fileID=2">' },
      ],
      files: { 1: { extension: 'png' }, 3: { extension: 'jpg' } },
    },
    base,
    'mock',
    async (url) => {
      calls.push(url)
      return new Response(Buffer.from('89504e470d0a1a0a', 'hex'))
    },
  )
  assert.deepEqual(
    calls,
    [1, 2, 3].map((n) => base + '/files/' + n),
  )
  assert.match(m.steps, /A&B.*图1/)
  assert.match(m.steps, /补充.*图2/)
  assert.equal(m.images.length, 3)
})

async function richText() {
  const m = await materials(
    {
      steps:
        '<p>A&hellip;B&copy;</p><p>1 < 2 且 4 > 3</p><img alt="a > b" src="/index.php?m=file&amp;f=read&amp;fileID=2">',
    },
    'https://example.invalid/api',
    'mock',
    async () => new Response(),
  )
  assert.equal(m.steps, 'A…B©\n1 < 2 且 4 > 3\n[图1]')
}
test('实体、比较符和图片属性', richText)
