import envPaths from 'env-paths'
import which from 'which'
import { Entry } from '@napi-rs/keyring'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { saveJSON } from './io.js'
import { origin as defaultOrigin } from './shared.js'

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

export function loadOrigin() {
  if (process.env.ZENTAO_ORIGIN) {
    try {
      return normalizeOrigin(process.env.ZENTAO_ORIGIN)
    } catch {
      return defaultOrigin
    }
  }
  const file = configPath()
  if (!existsSync(file)) return defaultOrigin
  try {
    const data = JSON.parse(readFileSync(file, 'utf8'))
    return data?.origin ? normalizeOrigin(data.origin) : defaultOrigin
  } catch {
    return defaultOrigin
  }
}

export function saveOrigin(input) {
  const normalized = normalizeOrigin(input)
  saveJSON(configPath(), { origin: normalized })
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
  if (process.env.ZBUG_CODEX_PATH && existsSync(process.env.ZBUG_CODEX_PATH)) {
    const p = process.env.ZBUG_CODEX_PATH
    return p.endsWith('.js')
      ? { command: process.execPath, args: [p] }
      : { command: p, args: [] }
  }

  const fromPath = which.sync('codex', { nothrow: true })
  if (fromPath) return { command: fromPath, args: [] }

  const candidates =
    process.platform === 'win32'
      ? [
          process.env.APPDATA &&
            join(
              process.env.APPDATA,
              'npm',
              'node_modules',
              '@openai',
              'codex',
              'bin',
              'codex.js',
            ),
        ]
      : [
          '/opt/homebrew/bin/codex',
          '/usr/local/bin/codex',
          join(homedir(), '.npm-global', 'bin', 'codex'),
        ]

  for (const candidate of candidates) {
    if (candidate && existsSync(candidate)) {
      return candidate.endsWith('.js')
        ? { command: process.execPath, args: [candidate] }
        : { command: candidate, args: [] }
    }
  }

  return null
}
