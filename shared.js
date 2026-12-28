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
