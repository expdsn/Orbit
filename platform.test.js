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
  loadConfig,
  saveConfig,
} from './platform.js'
import { isLegacyVersionBug } from './shared.js'
import { buildAiInvocation, parseAiReport } from './ai-cli.js'

test('isLegacyVersionBug 仅排除当前版本的遗留工单，保留历史版本遗留', () => {
  assert.equal(isLegacyVersionBug('【V3.1.0版本遗留】【APP】导出失败', 'V3.1.0'), true)
  assert.equal(isLegacyVersionBug('【V3.1.0】版本遗留 导出失败', '3.1.0'), true)
  assert.equal(isLegacyVersionBug('[v3.1.0 遗留] 页面白屏', 'V3.1.0'), true)
  assert.equal(isLegacyVersionBug('【V3.0.0版本遗留】【APP】导出失败', 'V3.1.0'), false)
  assert.equal(isLegacyVersionBug('【V3.1.0版本遗留】【APP】导出失败', ''), false)
  assert.equal(isLegacyVersionBug('【V3.1.0】新需求 页面白屏', 'V3.1.0'), false)
  assert.equal(isLegacyVersionBug('【低版本兼容测试】样式错位', 'V3.1.0'), false)
})

test('ai-cli 支持主流 AI CLI 命令构造、配置保存与 JSON 报告解析', () => {
  const dir = mkdtempSync(join(tmpdir(), 'orbit-ai-'))
  const prevDir = process.env.ZBUG_DATA_DIR
  try {
    process.env.ZBUG_DATA_DIR = dir
    const fakeBin = join(dir, 'fake-cli')
    writeFileSync(fakeBin, '#!/bin/sh\n')

    const claude = buildAiInvocation(
      {
        provider: 'claude',
        path: fakeBin,
        model: 'claude-sonnet-4-6',
        reasoning: 'high',
        extraArgs: '--verbose',
      },
      { prompt: 'fix bug', schema: 's.json', result: 'r.json', targets: [{ path: '/a' }, { path: '/b' }] },
    )
    assert.equal(claude.command, fakeBin)
    assert.ok(claude.args.includes('-p'))
    assert.ok(claude.args.includes('--model'))
    assert.ok(claude.args.includes('claude-sonnet-4-6'))
    assert.ok(claude.args.includes('--effort'))
    assert.ok(claude.args.includes('high'))
    assert.ok(claude.args.includes('--add-dir'))
    assert.equal(claude.usesResultFile, false)

    const codex = buildAiInvocation(
      { provider: 'codex', path: fakeBin, model: 'gpt-5.4', reasoning: 'xhigh' },
      { prompt: 'fix bug', schema: 's.json', result: 'r.json' },
    )
    assert.ok(codex.args.includes('-c'))
    assert.ok(codex.args.includes('model_reasoning_effort=xhigh'))

    const gemini = buildAiInvocation(
      { provider: 'gemini', path: fakeBin, model: 'gemini-2.5-pro' },
      { prompt: 'fix bug', schema: 's.json', result: 'r.json' },
    )
    assert.ok(gemini.args.includes('--yolo'))
    assert.ok(gemini.args.includes('gemini-2.5-pro'))

    const agy = buildAiInvocation(
      { provider: 'antigravity', path: fakeBin, model: 'gemini-4-neon-medium', reasoning: 'medium' },
      { prompt: 'fix bug', schema: 's.json', result: 'r.json' },
    )
    assert.ok(agy.args.includes('--mode'))
    assert.ok(agy.args.includes('accept-edits'))
    assert.ok(agy.args.includes('--effort'))
    assert.ok(agy.args.includes('medium'))
    assert.ok(agy.args.includes('gemini-4-neon-medium'))
    assert.equal(agy.args.at(-2), '-p')
    assert.match(agy.args.at(-1), /fix bug/)
    assert.equal(agy.input, '')

    const qoder = buildAiInvocation(
      { provider: 'qoder', path: fakeBin, model: 'performance' },
      { prompt: 'fix bug', schema: 's.json', result: 'r.json' },
    )
    assert.ok(qoder.args.includes('--yolo'))
    assert.ok(qoder.args.includes('performance'))
    assert.equal(qoder.args.at(-2), '-p')
    assert.match(qoder.args.at(-1), /fix bug/)

    const parsed = parseAiReport(
      '已完成修复\n```json\n{"verified":true,"outcome":"verified","summary":"已修复","tests":"npm test 通过"}\n```',
    )
    assert.equal(parsed.verified, true)
    assert.equal(parsed.outcome, 'verified')

    saveConfig({ currentVersion: 'V3.2.0', ai: { provider: 'claude', model: 'sonnet' } })
    const loaded = loadConfig()
    assert.equal(loaded.currentVersion, 'V3.2.0')
    assert.equal(loaded.ai.provider, 'claude')
    assert.equal(loaded.ai.model, 'sonnet')
  } finally {
    if (prevDir === undefined) delete process.env.ZBUG_DATA_DIR
    else process.env.ZBUG_DATA_DIR = prevDir
    rmSync(dir, { recursive: true, force: true })
  }
})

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
