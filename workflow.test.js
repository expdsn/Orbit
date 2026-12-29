import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, rmSync, existsSync } from 'node:fs'
import { execFileSync, spawnSync, fork } from 'node:child_process'
import { once } from 'node:events'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { pathToFileURL } from 'node:url'
import { api, snapshot } from './api.js'
import { validateContext } from './context.js'
const png =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII='
test('补充材料的数量、类型及内容校验', () => {
  assert.throws(() => validateContext({ images: Array(6).fill(png) }), /5 张/)
  assert.throws(
    () => validateContext({ images: ['file:///bad.png'] }),
    /仅支持/,
  )
  assert.throws(
    () => validateContext({ images: ['data:image/png;base64,ZmFrZQ=='] }),
    /图片内容/,
  )
  assert.throws(() => validateContext({ note: '字'.repeat(8001) }), /8000/)
})

test('跨产品分页并按编号去重', async () => {
  const client = api('', 'test', async (path) => {
    const page = Number(
      new URL(path, 'https://test.invalid').searchParams.get('page'),
    )
    const p = path.split('/')[2]
    return Response.json({ total: 2, bugs: [{ id: Number(p) * 10 + page }] })
  })
  assert.deepEqual(
    (await client.list(['1', '2'])).map((b) => b.id),
    [22, 21, 12, 11],
  )
})
test('分页重复时停止', async () => {
  await assert.rejects(
    api('', 'x', async () =>
      Response.json({ total: 2, bugs: [{ id: 1 }] }),
    ).list(['1']),
    /分页/,
  )
})
const mock = String.raw`
import {syncBuiltinESMExports} from 'node:module'
import cp from 'node:child_process'
import rl from 'node:readline/promises'
import fs from 'node:fs'
import assert from 'node:assert/strict'
Object.defineProperty(process.stdin,'isTTY',{value:true})
const scenario=process.env.SCENARIO
const replies=['7','y',scenario==='cancel'?'n':'y']
rl.createInterface=()=>({question:async()=>replies.shift(),close(){}})
cp.spawnSync=(bin,args,opts)=>{
  assert.equal(opts.env.ZENTAO_TOKEN,undefined)
  assert.match(opts.input,/test bug/)
  if(process.send){
    assert.ok(opts.input.includes('回归 https://example.invalid/bug'))
    const images=args.flatMap((arg,i)=>arg==='--image'?[args[i+1]]:[])
    assert.equal(images.length,2)
    for(const image of images)assert.equal(fs.readFileSync(image).toString('hex',0,8),'89504e470d0a1a0a')
    process.send({images})
  }
  fs.writeFileSync('fix.txt','fixed\n')
  if(scenario.startsWith('multi')){
    const dirs=args.flatMap((arg,i)=>arg==='--add-dir'?[args[i+1]]:[])
    assert.equal(dirs.length,2)
    fs.writeFileSync(dirs[0]+'/other.txt','fixed\n')
  }
  const outcome=scenario==='fail'?'failed':scenario||'verified'
  fs.writeFileSync(args[args.indexOf('-o')+1],JSON.stringify({outcome:['failed','needs_info','needs_verification'].includes(outcome)?outcome:'verified',verified:!['failed','needs_info','needs_verification'].includes(outcome),tests:'mock tests',summary:'fixed'}))
  return {status:0}
}
syncBuiltinESMExports()
const bug={id:7,product:2,title:'test bug',status:'active',assignedTo:{account:'someone'}}
let reads=0
global.fetch=async(url,opts)=>{
  const path=new URL(url).pathname.split('/v1')[1]
  assert.equal(opts.headers.Token,'mock')
  if(path==='/user')return Response.json({profile:{account:'myself'}})
  if(path==='/projects')return Response.json({total:0,projects:[]})
  if(path==='/products')return Response.json({total:1,products:[{id:2,name:'demo'}]})
  if(path==='/products/2/bugs')return Response.json({total:1,bugs:[bug]})
  if(path==='/bugs/7'){
    if(++reads===2 && scenario==='stale')bug.title='changed'
    return Response.json(bug)
  }
  assert.equal(path,'/bugs/7/resolve')
  assert.equal(opts.method,'POST')
  const body=JSON.parse(opts.body)
  assert.equal(body.assignedTo,'myself')
  assert.equal(body.resolution,'fixed')
  if(scenario.startsWith('multi')){
    assert.equal(scenario,'multi')
    assert.equal(body.comment,['repo','second'].map(name=>name+' · Git commit '+cp.execFileSync('git',['-C','../'+name,'rev-parse','HEAD'],{encoding:'utf8'}).trim()).join('\n'))
  }else assert.equal(body.comment,'Git commit '+cp.execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim())
  fs.writeFileSync('sent','yes')
  if(scenario==='offline')return Response.json({},{status:500})
  Object.assign(bug,body,{status:'resolved'})
  return Response.json(bug)
}
`
for (const scenario of ['web', 'local', 'multi', 'multiPartial'])
  test(scenario, async (t) => {
    const dir = mkdtempSync(join(tmpdir(), 'zbug-check-'))
    t.after(() => rmSync(dir, { force: true, recursive: true }))
    const cwd = join(dir, 'repo')
    execFileSync('git', ['init', '-q', cwd])
    const git = (...args) =>
      execFileSync('git', args, { cwd, encoding: 'utf8' }).trim()
    git('config', 'user.name', 'Tester')
    git('config', 'user.email', 'test@example.invalid')
    git('config', 'commit.gpgsign', 'false')
    git('commit', '--allow-empty', '-m', 'initial')
    const hook = join(dir, 'mock.mjs')
    writeFileSync(hook, mock)
    const multi = scenario.startsWith('multi')
    const targets = multi
      ? ['repo', 'second', 'untouched'].map((name) => {
          const path = join(dir, name)
          if (path !== cwd) {
            git('clone', '-q', cwd, path)
            git('-C', path, 'config', 'user.name', 'Tester')
            git('-C', path, 'config', 'user.email', 'test@example.invalid')
            git('-C', path, 'config', 'commit.gpgsign', 'false')
            if (name === 'second' && scenario === 'multiPartial') {
              git('-C', path, 'config', 'commit.gpgsign', 'true')
              git('-C', path, 'config', 'gpg.program', 'missing-gpg-zbug')
            }
          }
          return {
            id: name,
            name,
            path,
            branch: git('branch', '--show-current'),
          }
        })
      : undefined
    if (multi || scenario === 'web' || scenario === 'local') {
      let resume
      for (const result of multi
        ? [scenario]
        : scenario === 'local'
          ? ['needs_verification', 'changed', 'direct']
          : ['needs_info', 'needs_verification', 'failed', 'verified']) {
        const child = fork(
          join(import.meta.dirname, 'server.js'),
          ['--worker', '7'],
          {
            serialization: 'advanced',
            cwd,
            execArgv: ['--import', pathToFileURL(hook).href],
            silent: true,
            timeout: multi ? 60000 : 20000,
            env: {
              ...process.env,
              ZBUG_DATA_DIR: dir,
              ZENTAO_TOKEN: 'mock',
              ZBUG_CODEX_PATH: hook,
              SCENARIO: result,
              ZENTAO_ME: 'myself',
              ZENTAO_BRANCH: git('branch', '--show-current'),
              ZENTAO_STAMP: snapshot({
                title: 'test bug',
                assignedTo: 'someone',
              }),
            },
          },
        )
        const state = {}
        const commitOnly = ['changed', 'direct'].includes(result)
        if (result === 'changed')
          writeFileSync(join(cwd, 'fix.txt'), 'changed after preview\n')
        if (result === 'direct') writeFileSync(join(cwd, 'fix.txt'), 'fixed\n')
        child.on('message', (m) => {
          Object.assign(state, m)
          if (m.requestContext)
            child.send({
              resume,
              ...(multi ? { targets } : {}),
              commitOnly,
              ...validateContext({
                note: '回归 https://example.invalid/bug',
                images: [png, png],
              }),
            })
          if (m.phase === 'review') {
            assert.match(state.diff, /fix.txt/)
            assert.equal(git('rev-list', '--count', 'HEAD'), '1')
            child.send('approve')
          }
        })
        const [code] = await once(child, 'exit')
        if (multi) {
          const partial = scenario === 'multiPartial'
          assert.equal(code, partial ? 1 : 0, state.error)
          assert.match(state.diff, /other.txt/)
          assert.match(state.diff, /无改动/)
          assert.equal(state.commits.length, partial ? 1 : 2)
          assert.equal(!!state.partial, partial)
          assert.equal(existsSync(join(cwd, 'sent')), !partial)
          assert.deepEqual(
            targets.map((t) =>
              git('-C', t.path, 'rev-list', '--count', 'HEAD'),
            ),
            ['2', partial ? '1' : '2', '1'],
          )
          continue
        }
        if (result === 'changed') {
          assert.equal(code, 1)
          assert.match(state.error, /文件已变化/)
          assert.equal(git('rev-list', '--count', 'HEAD'), '1')
          continue
        }
        assert.equal(code, 0, state.error)
        if (result === 'direct') {
          assert.equal(state.sha, git('rev-parse', 'HEAD'))
          assert.match(git('log', '-1', '--format=%s'), /待验证/)
          assert.equal(git('rev-list', '--count', 'HEAD'), '2')
          assert.equal(state.images, undefined)
          assert.equal(existsSync(join(cwd, 'sent')), false)
          assert.equal(
            existsSync(join(cwd, '.git', 'zbug-pending.json')),
            false,
          )
          continue
        }
        if (result !== 'verified') {
          if (result === 'needs_verification')
            assert.match(state.diff, /fix.txt/)
          assert.equal(state.outcome, result)
          assert.equal(git('rev-list', '--count', 'HEAD'), '1')
          assert.equal(existsSync(join(cwd, 'sent')), false)
          assert.ok(state.checkpoint.tree)
          resume = state.checkpoint
          continue
        }
        assert.equal(state.phase, 'review')
        assert.ok(state.images.every((path) => !existsSync(path)))
        assert.equal(state.sha, git('rev-parse', 'HEAD'))
        assert.equal(existsSync(join(cwd, 'sent')), true)
      }
      return
    }
    const run = (name, ...args) =>
      spawnSync(
        process.execPath,
        [
          '--import',
          pathToFileURL(hook).href,
          join(import.meta.dirname, 'cli.js'),
          ...args,
        ],
        {
          cwd,
          encoding: 'utf8',
          env: { ...process.env, ZENTAO_TOKEN: 'mock', SCENARIO: name },
        },
      )
    const result = run(scenario)
    const sent = ['ok', 'offline'].includes(scenario)
    assert.equal(
      result.status,
      ['ok', 'cancel'].includes(scenario) ? 0 : 1,
      result.stdout + result.stderr,
    )
    assert.equal(existsSync(join(cwd, 'sent')), sent, result.stderr)
    assert.equal(git('rev-list', '--count', 'HEAD'), sent ? '2' : '1')
    assert.equal(git('diff', '--cached', '--name-only'), '')
    if (scenario === 'offline') {
      const retry = run('ok', 'retry')
      assert.equal(retry.status, 0, retry.stderr)
      assert.equal(git('rev-list', '--count', 'HEAD'), '2')
      assert.equal(existsSync(join(cwd, '.git', 'zbug-pending.json')), false)
    }
  })
