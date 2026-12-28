import envPaths from 'env-paths'
import which from 'which'
import { Entry } from '@napi-rs/keyring'
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

const SERVICE_NAME = 'com.orbit.zbug'
const ACCOUNT_NAME = 'zentao-172.18.120.92-8888'

export function getDataDir() {
  if (process.env.ZBUG_DATA_DIR) return process.env.ZBUG_DATA_DIR
  return envPaths('Orbit', { suffix: '' }).data
}

function keyringEntry() {
  return new Entry(SERVICE_NAME, ACCOUNT_NAME)
}

export function loadToken() {
  try {
    return keyringEntry().getPassword() || ''
  } catch {
    return ''
  }
}

export function saveToken(token) {
  keyringEntry().setPassword(token)
}

export function clearToken() {
  try {
    keyringEntry().deletePassword()
  } catch {
    // Ignore when no credential is stored.
  }
}

export function tokenFingerprint() {
  const value = loadToken()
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
