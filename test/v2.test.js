import { test } from 'node:test'
import assert from 'node:assert/strict'
import { setImmediate as tick } from 'node:timers/promises'
import { createRuntime } from '../lib/index.js'
import { makeFakeCtx, makeFakePty } from './helpers/fake-ctx.mjs'

function setup(t) {
  const pty = makeFakePty()
  const notices = []
  const owner = { id: 'a1', status: 'idle', followup: n => notices.push(n), ctx: { on() {} }, session: { header: { cwd: 'F:/ws' } } }
  const ctx = makeFakeCtx({
    subprocess: { spawnTerminal: async () => pty.handle },
    get: key => key === 'sandbox' ? { confine: async argv => ({ argv: ['runner', ...argv] }) } : undefined,
    jobs: { start(spec) {
      spec.run({ append() {}, updateProgress() {} }).done.catch(() => {})
      return 'job'
    } },
  })
  const rt = createRuntime(ctx, { shellPath: 'C:\\Program Files\\PowerShell\\7\\pwsh.exe', shellDialect: 'pwsh', ptyBackend: 'host' })
  t.after(() => { pty.exit(); rt.shutdown() })
  async function issue(args) {
    const before = pty.writeCalls().length
    const result = rt.toolExec(owner, { command: 'echo demo', waitMs: 1000, ...args })
    if (!before) pty.emit('__DSH_BGTERM_READY__\r\n')
    await tick()
    const wrapper = pty.writeCalls().at(-1)
    assert.ok(pty.writeCalls().length > before, 'command was not written')
    const [start, end] = wrapper.match(/__DSH_BGTERM_[a-f0-9-]+_[SE]__/g)
    pty.emit(`${start}\r\n`)
    return { result, end }
  }
  return { issue, pty, notices, rt, owner }
}

test('日志匹配与退出分离，面板不消费游标，跨代查询有界', async t => {
  const { issue, pty, notices, rt, owner } = setup(t)
  const first = await issue({ label: 'dev', waitFor: '就绪', watch: ['就绪', '就绪'], notifyOnExit: true })
  pty.emit('服务就')
  pty.emit('绪\r\n就绪\r\n')
  const early = await first.result
  const { sessionId } = early
  assert.equal(early.enforcement, 'confined')
  assert.equal(early.wakeReason, 'output-match')
  assert.equal(early.commandSettled, false)
  assert.equal(early.waitExpired, false)
  assert.equal(notices.length, 1)
  assert.ok(!JSON.stringify(notices).includes('就绪'))
  const before = await rt.toolState(owner, { sessionId })
  assert.equal(rt.panel.list(owner)[0].label, 'dev')
  assert.match(rt.panel.logs(owner, sessionId).output, /服务就绪/)
  assert.throws(() => rt.panel.logs({ id: 'other' }, sessionId))
  pty.emit(`${first.end}1`)
  await tick()
  assert.equal((await rt.toolState(owner, { sessionId })).commandRunning, true)
  pty.emit('27\r\n')
  await tick()
  assert.equal(notices.length, 2)
  const old = await rt.toolRead(owner, { sessionId, generation: 1, contains: ['服务'] })
  assert.equal(old.nextCursor, 0)
  assert.ok(before.unreadBytes > 0)
  assert.match(old.text, /服务就绪/)
  const second = await issue({ sessionId, label: 'check', notifyOnExit: false })
  pty.emit(`second\r\n${second.end}0\r\n`)
  assert.equal((await second.result).commandExitCode, 0)
  const state = await rt.toolState(owner, { sessionId, history: 2 })
  assert.deepEqual(state.history.map(x => x.exitCode), [127, 0])
  assert.equal(state.noticesRemaining, 6)
  assert.doesNotMatch((await rt.toolRead(owner, { sessionId, generation: 1 })).text, /second/)
  assert.doesNotMatch((await rt.toolRead(owner, { sessionId, generation: 2 })).text, /就绪/)
  await assert.rejects(rt.toolRead(owner, { sessionId, generation: 3 }), /not retained/)
})

test('非法监听条件不占用会话，监听与结束通知共享预算', async t => {
  const { issue, pty, notices, rt, owner } = setup(t)
  await assert.rejects(rt.toolExec(owner, { command: 'echo demo', waitFor: '' }), /waitFor/)
  assert.equal(rt.panel.list(owner).length, 0)
  const { result, end } = await issue({ watch: [...'abcdefgh'], notifyOnExit: true })
  pty.emit(`abcdefgh\r\n${end}0\r\n`)
  const { sessionId } = await result
  assert.equal(notices.length, 8)
  assert.equal((await rt.toolState(owner, { sessionId })).noticesRemaining, 0)
  await assert.rejects(rt.panel.signal(owner, sessionId, false), /No active command/)
  assert.deepEqual(await rt.panel.signal(owner, sessionId, true), { ok: true })
})
