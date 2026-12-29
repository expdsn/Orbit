import envPaths from 'env-paths'
import which from 'which'
import { Entry } from '@napi-rs/keyring'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { saveJSON } from './io.js'
import { origin as defaultOrigin } from './shared.js'
import { DEFAULT_AI_CONFIG, resolveAiBinary } from './ai-cli.js'

const SERVICE_NAME = 'com.orbit.zbug'

export function getDataDir() {
  if (process.env.ZBUG_DATA_DIR) return process.env.ZBUG_DATA_DIR
  return envPaths('Orbit', { suffix: '' }).data
}

export function normalizeOrigin(input) {
  const raw = String(input ?? '').trim()
  if (!raw) throw Error('请输入禅道地址')
  let parsed
  try {
    parsed = new URL(raw)
  } catch {
    throw Error('禅道地址格式无效，请输入完整 http:// 或 https:// 地址')
  }
  if (!['http:', 'https:'].includes(parsed.protocol) || !parsed.host) {
    throw Error('禅道地址仅支持 http:// 或 https://')
  }
  return parsed.origin
}

function configPath() {
  return join(getDataDir(), 'config.json')
}

export function loadConfig() {
  const file = configPath()
  let stored = {}
  if (existsSync(file)) {
    try {
      const parsed = JSON.parse(readFileSync(file, 'utf8'))
      if (parsed && typeof parsed === 'object') stored = parsed
    } catch {}
  }
  const ai = {
    ...DEFAULT_AI_CONFIG,
    ...(stored.ai && typeof stored.ai === 'object' ? stored.ai : {}),
  }
  return {
    origin: stored.origin || defaultOrigin,
    currentVersion:
      typeof stored.currentVersion === 'string' ? stored.currentVersion : '',
    ai,
  }
}

export function saveConfig(patch) {
  const prev = loadConfig()
  const next = {
    ...prev,
    ...patch,
    ai: {
      ...prev.ai,
      ...(patch.ai || {}),
    },
  }
  saveJSON(configPath(), next)
  return next
}

export function loadOrigin() {
  if (process.env.ZENTAO_ORIGIN) {
    try {
      return normalizeOrigin(process.env.ZENTAO_ORIGIN)
    } catch {
      return defaultOrigin
    }
  }
  try {
    return normalizeOrigin(loadConfig().origin)
  } catch {
    return defaultOrigin
  }
}

export function saveOrigin(input) {
  const normalized = normalizeOrigin(input)
  saveConfig({ origin: normalized })
  return normalized
}

function accountKey(origin = loadOrigin()) {
  const host = new URL(normalizeOrigin(origin)).host.replaceAll(':', '-')
  return `zentao-${host}`
}

function keyringEntry(origin) {
  return new Entry(SERVICE_NAME, accountKey(origin))
}

export function loadToken(origin) {
  try {
    return keyringEntry(origin).getPassword() || ''
  } catch {
    return ''
  }
}

export function saveToken(token, origin) {
  keyringEntry(origin).setPassword(token)
}

export function clearToken(origin) {
  try {
    keyringEntry(origin).deletePassword()
  } catch {
    // Ignore when no credential is stored.
  }
}

export function tokenFingerprint(origin) {
  const value = loadToken(origin)
  return value ? createHash('sha256').update(value).digest('hex') : null
}

export function findCodexCli() {
  const resolved = resolveAiBinary('codex')
  return resolved ? { command: resolved.command, args: resolved.args } : null
}
