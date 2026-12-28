import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, existsSync } from 'node:fs'
import { check, clean } from './api.js'
import { join, resolve, relative, isAbsolute } from 'node:path'
import { tmpdir } from 'node:os'
export const git = (...args) =>
  execFileSync('git', args, {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'inherit'],
  }).trim()
function preview(validate = true, capture) {
  // Use a disposable index so new files are visible without staging them for the user.
  const dir = mkdtempSync(join(tmpdir(), 'zbug-review-'))
  const env = { ...process.env, GIT_INDEX_FILE: join(dir, 'index') }
  const run = (...args) => execFileSync('git', args, { env, encoding: 'utf8' })
  try {
    run('read-tree', 'HEAD')
    run('add', '-A', '--', '.')
    if (validate) run('diff', '--cached', '--check')
    if (capture) capture(run('--no-pager', 'diff', '--cached'))
    return run('write-tree').trim()
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

// The web worker runs one task per process. Never yield while changing its cwd.
export function inside(path, fn) {
  const original = process.cwd()
  try {
    process.chdir(path)
    return fn()
  } finally {
    process.chdir(original)
  }
}

export async function runRepair(
  { targets, resume, commitOnly },
  { fix, bug, stamp, recheck, review, notify },
) {
  const each = (fn) =>
    targets.map((repo, i) => inside(repo.path, () => fn(repo, i)))
  const saved = resume?.entries
  const before = each((repo, i) => {
    for (const other of targets)
      if (other !== repo) {
        const rel = relative(repo.path, other.path)
        check(
          isAbsolute(rel) ||
            rel.startsWith('..\\') ||
            rel.startsWith('../') ||
            rel === '..',
          '不能同时选择嵌套的 Git 仓库',
        )
      }
    const head = git('rev-parse', 'HEAD')
    const branch = git('branch', '--show-current')
    check(
      branch &&
        branch === repo.branch &&
        !existsSync(
          resolve(git('rev-parse', '--git-path', 'zbug-pending.json')),
        ),
      repo.name + ' 分支已变更或存在待回写记录',
    )
    if (commitOnly || git('status', '--porcelain')) {
      const prior = saved?.[i]
      check(
        prior?.id === repo.id &&
          prior.head === head &&
          prior.branch === branch &&
          prior.index === git('write-tree') &&
          prior.tree === preview(false),
        repo.name + ' 工作区文件已变化，请核对后重试',
      )
    }
    return { id: repo.id, head, branch }
  })
  let entries
  if (commitOnly) {
    check(resume.stamp === stamp, '单据已变化，请重新核对')
    entries = saved
  } else {
    let outcome
    notify({ phase: 'running' })
    try {
      outcome = fix()
    } finally {
      const diffs = []
      entries = each((repo, i) => {
        const original = before[i]
        check(
          original.head === git('rev-parse', 'HEAD') &&
            original.branch === git('branch', '--show-current'),
          repo.name + ' 提交或分支已变化',
        )
        const tree = preview(false, (diff) =>
          diffs.push(
            '【' +
              repo.name +
              ' · ' +
              repo.branch +
              '】\n' +
              (diff || '无改动'),
          ),
        )
        return {
          ...original,
          tree,
          index: git('write-tree'),
          changed: tree !== git('rev-parse', 'HEAD^{tree}'),
        }
      })
      notify({
        checkpoint: {
          ...(entries.length === 1 ? entries[0] : {}),
          entries,
          stamp,
        },
      })
      if (entries.some((e) => e.changed)) notify({ diff: diffs.join('\n\n') })
    }
    if (outcome !== 'verified') {
      notify({ outcome })
      return null
    }
    check(
      entries.some((e) => e.changed),
      '所选仓库均无改动',
    )
    if (!(await review())) return null
  }
  await recheck()
  function guard(repo, i) {
    const e = entries[i]
    check(
      e.head === git('rev-parse', 'HEAD') &&
        e.branch === git('branch', '--show-current') &&
        e.index === git('write-tree') &&
        e.tree === preview(true),
      repo.name + ' 与审查时不一致，停止提交',
    )
    check(
      !existsSync(resolve(git('rev-parse', '--git-path', 'zbug-pending.json'))),
      repo.name + ' 存在待回写记录',
    )
  }
  each(guard)
  const commits = []
  try {
    each((repo, i) => {
      if (!entries[i].changed) return
      if (entries.length > 1) guard(repo, i)
      git('add', '-A', '--', '.')
      check(git('write-tree') === entries[i].tree, '暂存区与预览不符')
      git('diff', '--cached', '--check')
      git(
        'commit',
        '-m',
        'fix: #' +
          bug.id +
          ' ' +
          clean(bug.title).slice(0, 100) +
          (commitOnly ? ' [待验证]' : ''),
      )
      const sha = git('rev-parse', 'HEAD')
      check(sha !== entries[i].head, '未生成提交')
      commits.push({ name: repo.name, path: repo.path, sha })
      check(
        git('rev-parse', 'HEAD^{tree}') === entries[i].tree,
        '实际提交与审查内容不符',
      )
    })
  } catch (err) {
    if (commits.length) notify({ partial: true, commits })
    throw err
  }
  check(commits.length, '没有代码改动')
  notify({ sha: commits[0].sha, commits })
  return commitOnly ? null : commits
}
