import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import {
  getDataDir,
  findCodexCli,
  normalizeOrigin,
  loadOrigin,
  saveOrigin,
} from './platform.js'

test('normalizeOrigin 与 loadOrigin/saveOrigin 正确规范化并持久化禅道地址', () => {
  assert.equal(
    normalizeOrigin(' http://zentao.internal:8080/index.php?m=bug '),
    'http://zentao.internal:8080',
  )
  assert.equal(normalizeOrigin('https://zentao.example.com/'), 'https://zentao.example.com')
  assert.throws(() => normalizeOrigin(''), /请输入禅道地址/)
  assert.throws(() => normalizeOrigin('ftp://zentao.example.com'), /仅支持/)
  assert.throws(() => normalizeOrigin('not-a-url'), /格式无效/)

  const dir = mkdtempSync(join(tmpdir(), 'orbit-origin-'))
  const prevDir = process.env.ZBUG_DATA_DIR
  const prevOrigin = process.env.ZENTAO_ORIGIN
  try {
    process.env.ZBUG_DATA_DIR = join(dir, 'nested', 'data')
    delete process.env.ZENTAO_ORIGIN
    assert.equal(saveOrigin('https://pm.demo.local:9443/path'), 'https://pm.demo.local:9443')
    assert.equal(loadOrigin(), 'https://pm.demo.local:9443')

    process.env.ZENTAO_ORIGIN = 'http://override.local:8888/'
    assert.equal(loadOrigin(), 'http://override.local:8888')
  } finally {
    if (prevDir === undefined) delete process.env.ZBUG_DATA_DIR
    else process.env.ZBUG_DATA_DIR = prevDir
    if (prevOrigin === undefined) delete process.env.ZENTAO_ORIGIN
    else process.env.ZENTAO_ORIGIN = prevOrigin
    rmSync(dir, { recursive: true, force: true })
  }
})

test('getDataDir 优先使用 ZBUG_DATA_DIR，否则返回跨平台标准目录', () => {
  const prev = process.env.ZBUG_DATA_DIR
  try {
    process.env.ZBUG_DATA_DIR = '/custom/orbit-data'
    assert.equal(getDataDir(), '/custom/orbit-data')

    delete process.env.ZBUG_DATA_DIR
    const fallback = getDataDir()
    assert.equal(typeof fallback, 'string')
    assert.ok(fallback.length > 0)
    assert.match(fallback, /Orbit/i)
  } finally {
    if (prev === undefined) delete process.env.ZBUG_DATA_DIR
    else process.env.ZBUG_DATA_DIR = prev
  }
})

test('findCodexCli 支持通过 ZBUG_CODEX_PATH 指定 JS 或可执行文件', () => {
  const dir = mkdtempSync(join(tmpdir(), 'orbit-platform-'))
  const prev = process.env.ZBUG_CODEX_PATH
  try {
    const jsFile = join(dir, 'codex.js')
    writeFileSync(jsFile, 'console.log("ok")\n')
    process.env.ZBUG_CODEX_PATH = jsFile
    const foundJs = findCodexCli()
    assert.equal(foundJs.command, process.execPath)
    assert.deepEqual(foundJs.args, [jsFile])

    const binFile = join(dir, 'codex')
    writeFileSync(binFile, '#!/bin/sh\n')
    process.env.ZBUG_CODEX_PATH = binFile
    const foundBin = findCodexCli()
    assert.equal(foundBin.command, binFile)
    assert.deepEqual(foundBin.args, [])
  } finally {
    if (prev === undefined) delete process.env.ZBUG_CODEX_PATH
    else process.env.ZBUG_CODEX_PATH = prev
    rmSync(dir, { recursive: true, force: true })
  }
})
