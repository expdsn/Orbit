import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { getDataDir, findCodexCli } from './platform.js'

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
