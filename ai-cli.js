import which from 'which'
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

export const REASONING_EFFORTS = ['', 'low', 'medium', 'high', 'xhigh']

export const AI_PROVIDERS = [
  {
    id: 'codex',
    name: 'OpenAI Codex CLI',
    bin: 'codex',
    bins: ['codex'],
    description: 'OpenAI 官方终端编程助手，原生支持截图与结构化输出',
    supportsImages: true,
    supportsReasoning: true,
    models: ['gpt-6.2-sol', 'gpt-6.3-astra'],
  },
  {
    id: 'claude',
    name: 'Claude Code',
    bin: 'claude',
    bins: ['claude'],
    description: 'Anthropic 官方 CLI（claude -p --permission-mode acceptEdits）',
    supportsImages: false,
    supportsReasoning: true,
    models: ['claude-sonnet-5-6', 'claude-opus-5-6'],
  },
  {
    id: 'gemini',
    name: 'Gemini CLI',
    bin: 'gemini',
    bins: ['gemini'],
    description: 'Google 官方终端助手（gemini --yolo）',
    supportsImages: false,
    supportsReasoning: false,
    models: ['gemini-3.8-flash', 'gemini-3-pro-preview'],
  },
  {
    id: 'antigravity',
    name: 'Antigravity CLI',
    bin: 'agy',
    bins: ['agy', 'antigravity'],
    description: 'Google Antigravity 终端代理 CLI（agy）',
    supportsImages: false,
    supportsReasoning: true,
    models: ['gemini-4-neon-medium', 'claude-sonnet-5-5-medium'],
  },
  {
    id: 'qoder',
    name: 'Qoder CLI',
    bin: 'qoder',
    bins: ['qoder', 'qodercli'],
    description: 'Qoder 智能研发终端 CLI（qoder --yolo -p）',
    supportsImages: false,
    supportsReasoning: false,
    models: ['auto', 'performance'],
  },
  {
    id: 'qwen',
    name: 'Qwen Code',
    bin: 'qwen',
    bins: ['qwen'],
    description: '通义千问官方终端编程助手（qwen --yolo）',
    supportsImages: false,
    supportsReasoning: false,
    models: ['qwen3-coder-plus', 'qwen3-coder-flash'],
  },
  {
    id: 'cursor',
    name: 'Cursor Agent CLI',
    bin: 'cursor-agent',
    bins: ['cursor-agent'],
    description: 'Cursor 官方命令行代理（cursor-agent -p）',
    supportsImages: false,
    supportsReasoning: true,
    models: ['claude-sonnet-5-6', 'gpt-6.2-sol'],
  },
  {
    id: 'aider',
    name: 'Aider',
    bin: 'aider',
    bins: ['aider'],
    description: '开源 AI 结对编程 CLI（aider --yes --no-auto-commits）',
    supportsImages: false,
    supportsReasoning: false,
    models: ['claude-sonnet-5-6', 'deepseek/deepseek-reasoner'],
  },
  {
    id: 'opencode',
    name: 'OpenCode',
    bin: 'opencode',
    bins: ['opencode'],
    description: '开源多模型终端编程 CLI（opencode run）',
    supportsImages: false,
    supportsReasoning: false,
    models: ['anthropic/claude-sonnet-5-6', 'openai/gpt-6.2-sol'],
  },
  {
    id: 'custom',
    name: '自定义 CLI',
    bin: '',
    bins: [],
    description: '自定义命令路径与参数模板（通过标准输入接收提示词）',
    supportsImages: false,
    supportsReasoning: true,
    models: [],
  },
]

export const DEFAULT_AI_CONFIG = {
  provider: 'codex',
  model: '',
  reasoning: '',
  path: '',
  extraArgs: '',
  modelsByProvider: {},
}

function candidatePaths(providerId, bin) {
  if (!bin) return []
  const home = homedir()
  if (process.platform === 'win32') {
    const appData = process.env.APPDATA || ''
    const localAppData = process.env.LOCALAPPDATA || ''
    const list = []
    if (providerId === 'codex' && appData) {
      list.push(
        join(appData, 'npm', 'node_modules', '@openai', 'codex', 'bin', 'codex.js'),
      )
    }
    if (appData) {
      list.push(join(appData, 'npm', `${bin}.cmd`), join(appData, 'npm', `${bin}.exe`))
    }
    if (localAppData) {
      list.push(join(localAppData, 'Programs', bin, `${bin}.exe`))
    }
    list.push(join(home, '.local', 'bin', `${bin}.exe`))
    return list
  }
  return [
    `/opt/homebrew/bin/${bin}`,
    `/usr/local/bin/${bin}`,
    join(home, '.local', 'bin', bin),
    join(home, '.npm-global', 'bin', bin),
  ]
}

export function resolveAiBinary(providerId, customPath = '') {
  const override = String(customPath || '').trim()
  if (override) {
    if (existsSync(override)) {
      return override.endsWith('.js')
        ? { command: process.execPath, args: [override], resolvedPath: override }
        : { command: override, args: [], resolvedPath: override }
    }
    const found = which.sync(override, { nothrow: true })
    if (found) return { command: found, args: [], resolvedPath: found }
    return null
  }

  if (providerId === 'codex' && process.env.ZBUG_CODEX_PATH) {
    const envPath = process.env.ZBUG_CODEX_PATH
    if (existsSync(envPath)) {
      return envPath.endsWith('.js')
        ? { command: process.execPath, args: [envPath], resolvedPath: envPath }
        : { command: envPath, args: [], resolvedPath: envPath }
    }
  }

  if (providerId === 'codex' && process.platform === 'win32' && process.env.APPDATA) {
    const codexJs = join(
      process.env.APPDATA,
      'npm',
      'node_modules',
      '@openai',
      'codex',
      'bin',
      'codex.js',
    )
    if (existsSync(codexJs)) {
      return { command: process.execPath, args: [codexJs], resolvedPath: codexJs }
    }
  }

  const meta = AI_PROVIDERS.find((p) => p.id === providerId)
  const bins = meta?.bins?.length ? meta.bins : meta?.bin ? [meta.bin] : []
  if (!bins.length) return null

  for (const bin of bins) {
    const fromPath = which.sync(bin, { nothrow: true })
    if (fromPath) return { command: fromPath, args: [], resolvedPath: fromPath }
  }

  for (const bin of bins) {
    for (const candidate of candidatePaths(providerId, bin)) {
      if (candidate && existsSync(candidate)) {
        return candidate.endsWith('.js')
          ? { command: process.execPath, args: [candidate], resolvedPath: candidate }
          : { command: candidate, args: [], resolvedPath: candidate }
      }
    }
  }
  return null
}

export function detectAiClis(aiConfig = DEFAULT_AI_CONFIG) {
  const customMap = aiConfig?.modelsByProvider || {}
  return AI_PROVIDERS.map((p) => {
    const customPath = aiConfig.provider === p.id ? aiConfig.path : ''
    const resolved = resolveAiBinary(p.id, customPath)
    const models = Array.isArray(customMap[p.id]) ? customMap[p.id] : p.models
    return {
      ...p,
      models,
      installed: !!resolved,
      detectedPath: resolved?.resolvedPath || '',
    }
  })
}

export function splitArgs(text = '') {
  const input = String(text || '').trim()
  if (!input) return []
  const args = []
  let current = ''
  let quote = ''
  for (let i = 0; i < input.length; i++) {
    const ch = input[i]
    if (quote) {
      if (ch === quote) quote = ''
      else current += ch
    } else if (ch === '"' || ch === "'") {
      quote = ch
    } else if (/\s/.test(ch)) {
      if (current) {
        args.push(current)
        current = ''
      }
    } else {
      current += ch
    }
  }
  if (current) args.push(current)
  return args
}

const JSON_REPORT_INSTRUCTION =
  '\n\n完成后请务必在回复末尾仅输出一个合法的 JSON 代码块（```json ... ```），包含字段：{"verified": boolean, "outcome": "verified"|"needs_info"|"needs_verification"|"failed", "summary": "中文摘要", "tests": "测试命令与结果"}。'

export function buildAiInvocation(
  aiConfig,
  { prompt, schema, result, targets = [], imageArgs = [], promptFile = '' },
) {
  const cfg = { ...DEFAULT_AI_CONFIG, ...aiConfig }
  const binary = resolveAiBinary(cfg.provider, cfg.path)
  if (!binary) {
    const label =
      AI_PROVIDERS.find((p) => p.id === cfg.provider)?.name || cfg.provider
    throw Error(`未找到 ${label}，请先安装或到「系统设置 -> AI 配置」中指定路径`)
  }
  const extra = splitArgs(cfg.extraArgs)
  const model = String(cfg.model || '').trim()
  const reasoning = String(cfg.reasoning || '').trim()
  const addDirs = targets.slice(1).flatMap((t) => ['--add-dir', t.path])

  if (cfg.provider === 'codex') {
    return {
      command: binary.command,
      args: [
        ...binary.args,
        'exec',
        ...(model ? ['--model', model] : []),
        ...(reasoning ? ['-c', `model_reasoning_effort=${reasoning}`] : []),
        ...addDirs,
        ...imageArgs,
        '--sandbox',
        'workspace-write',
        '--output-schema',
        schema,
        '-o',
        result,
        ...extra,
        '-',
      ],
      input: prompt,
      usesResultFile: true,
    }
  }

  const structuredPrompt = prompt + JSON_REPORT_INSTRUCTION

  if (cfg.provider === 'claude') {
    return {
      command: binary.command,
      args: [
        ...binary.args,
        '--permission-mode',
        'acceptEdits',
        ...(model ? ['--model', model] : []),
        ...(reasoning ? ['--effort', reasoning] : []),
        ...addDirs,
        ...extra,
        '-p',
      ],
      input: structuredPrompt,
      usesResultFile: false,
    }
  }

  if (cfg.provider === 'gemini' || cfg.provider === 'qwen') {
    return {
      command: binary.command,
      args: [
        ...binary.args,
        '--yolo',
        ...(model ? ['--model', model] : []),
        ...extra,
      ],
      input: structuredPrompt,
      usesResultFile: false,
    }
  }

  if (cfg.provider === 'antigravity') {
    return {
      command: binary.command,
      args: [
        ...binary.args,
        '--mode',
        'accept-edits',
        ...(model ? ['--model', model] : []),
        ...(reasoning ? ['--effort', reasoning] : []),
        ...addDirs,
        '--json-schema',
        schema,
        ...extra,
        '-p',
        structuredPrompt,
      ],
      input: '',
      usesResultFile: false,
    }
  }

  if (cfg.provider === 'qoder') {
    return {
      command: binary.command,
      args: [
        ...binary.args,
        '--yolo',
        ...(model ? ['--model', model] : []),
        ...extra,
        '-p',
        structuredPrompt,
      ],
      input: '',
      usesResultFile: false,
    }
  }

  if (cfg.provider === 'cursor') {
    return {
      command: binary.command,
      args: [
        ...binary.args,
        ...(model ? ['--model', model] : []),
        ...(reasoning ? ['--reasoning-effort', reasoning] : []),
        ...extra,
        '-p',
        structuredPrompt,
      ],
      input: '',
      usesResultFile: false,
    }
  }

  if (cfg.provider === 'aider') {
    return {
      command: binary.command,
      args: [
        ...binary.args,
        '--yes',
        '--no-auto-commits',
        ...(model ? ['--model', model] : []),
        '--message',
        structuredPrompt,
        ...extra,
      ],
      input: '',
      usesResultFile: false,
    }
  }

  if (cfg.provider === 'opencode') {
    return {
      command: binary.command,
      args: [
        ...binary.args,
        'run',
        ...(model ? ['--model', model] : []),
        ...extra,
        structuredPrompt,
      ],
      input: '',
      usesResultFile: false,
    }
  }

  const expanded = extra.map((arg) =>
    arg
      .replaceAll('{promptFile}', promptFile)
      .replaceAll('{schema}', schema)
      .replaceAll('{result}', result)
      .replaceAll('{model}', model)
      .replaceAll('{reasoning}', reasoning),
  )
  return {
    command: binary.command,
    args: [...binary.args, ...expanded],
    input: structuredPrompt,
    usesResultFile: false,
  }
}

export function parseAiReport(output = '') {
  const text = String(output || '').trim()
  const blocks = [...text.matchAll(/```(?:json)?\s*([\s\S]*?)```/gi)]
  const candidates = blocks.map((m) => m[1].trim()).reverse()
  const braceMatch = text.match(/\{[\s\S]*"outcome"[\s\S]*\}/)
  if (braceMatch) candidates.push(braceMatch[0])
  candidates.push(text)

  for (const candidate of candidates) {
    try {
      const parsed = JSON.parse(candidate)
      if (
        parsed &&
        typeof parsed === 'object' &&
        typeof parsed.verified === 'boolean' &&
        typeof parsed.outcome === 'string' &&
        typeof parsed.summary === 'string' &&
        typeof parsed.tests === 'string'
      ) {
        return parsed
      }
    } catch {}
  }
  return {
    verified: false,
    outcome: 'failed',
    summary: text.slice(-1200) || 'AI CLI 未返回结构化结果，请检查工作区变更',
    tests: '',
  }
}
