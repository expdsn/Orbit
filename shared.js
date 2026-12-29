export const origin = 'http://172.18.120.92:8888'
export const limits = {
  images: 5,
  bytes: 12 * 1024 * 1024,
  note: 8000,
  parallel: 4,
}
export const busy = (t) =>
  [
    'queued',
    'checking',
    'running',
    'review',
    'committing',
    'canceling',
  ].includes(t.phase)
export const retryable = (t) =>
  !t.archived &&
  ['needs_info', 'needs_verification', 'failed'].includes(t.phase)
export const scopeKey = ({ project, product }) =>
  project ? 'project:' + project : product ? 'product:' + product : ''

export function normalizeVersion(version = '') {
  return String(version ?? '')
    .trim()
    .replace(/^v/i, '')
    .toLowerCase()
}

export function isLegacyVersionBug(title = '', currentVersion = '') {
  const curVer = normalizeVersion(currentVersion)
  const text = String(title ?? '')
  if (!curVer || !text || !/遗留/.test(text)) return false

  const verMatch =
    text.match(/[【\[]\s*v?(\d+(?:\.\d+)+)\s*(?:版本)?遗留\s*[】\]]/i) ||
    text.match(/[【\[]\s*v?(\d+(?:\.\d+)+)\s*[】\]]\s*(?:版本)?遗留/i) ||
    text.match(/(?<![a-z0-9.])v?(\d+(?:\.\d+)+)\s*(?:版本)?遗留/i)
  if (!verMatch) return false
  return normalizeVersion(verMatch[1]) === curVer
}
