import { test } from 'node:test'
import assert from 'node:assert/strict'

import { registerTaskPanel } from '../lib/task-panel.mjs'

const endpoint = 'backgroundTerminal/panel'

function fixture() {
  const lead = { id: 'main' }
  const child = { id: 'child' }
  const nested = { id: 'nested' }
  const other = { id: 'fork' }
  const stale = { id: 'stale' }
  const all = [lead, other, child, stale, nested]
  const roots = new Map([[lead, lead], [child, lead], [nested, lead], [other, other]])
  let route
  const services = {
    agents: { get: id => all.find(agent => agent.id === id), list: () => all },
    subagents: {
      rootOf(agent) {
        if (!roots.has(agent)) throw new Error('unavailable')
        return roots.get(agent)
      },
      namesOf: agent => ({ self: agent === lead ? 'lead' : agent === nested ? 'child/nested' : agent.id }),
    },
    connection: { fetch: { register(definition) {
      route = definition
      return async () => { route = undefined }
    } } },
  }
  const calls = []
  const api = {
    list(owner) {
      assert.notEqual(owner, other)
      assert.notEqual(owner, stale)
      return [{ sessionId: `term-${owner.id}`, commandGeneration: 2 }]
    },
    logs(owner, id) {
      calls.push([owner, id])
      return { output: 'tail', truncated: true, lossy: false }
    },
    async signal(owner, id, close) {
      calls.push([owner, id, close])
      return { ok: true }
    },
  }
  const dispose = registerTaskPanel({ get: name => services[name] }, api)
  async function call(agentId, action, sessionId, generation = 2) {
    const request = new Request(`https://example.test/api/${endpoint}`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ type: 'client-request', rpcId: 'r1', method: endpoint, payload: { agentId, action, sessionId, generation } }),
    })
    const reply = await (await route.fetch(request)).json()
    assert.equal(reply.type, 'server-response')
    assert.equal(reply.rpcId, 'r1')
    return reply.result
  }
  return { call, lead, child, nested, services, roots, calls, api, dispose, route: () => route }
}

test('面板只注册 Connection 精确 POST 路由，随插件释放；无 UI 服务时跳过', async () => {
  assert.equal(registerTaskPanel({}, {}), undefined)
  const { route, dispose } = fixture()
  assert.equal(route().path, `/api/${endpoint}`)
  assert.deepEqual(route().methods, ['POST'])
  assert.equal(route().requestBody, 'buffered')
  await dispose()
  assert.equal(route(), undefined)
})

test('主会话聚合当前树，子会话只看自身，无法解析的树不扩大可见范围', async () => {
  const { call, services } = fixture()
  const result = await call('main', 'list')
  assert.deepEqual(result.value.tasks, [
    { sessionId: 'term-main', commandGeneration: 2, ownerName: 'lead' },
    { sessionId: 'term-child', commandGeneration: 2, ownerName: 'child' },
    { sessionId: 'term-nested', commandGeneration: 2, ownerName: 'child/nested' },
  ])
  assert.deepEqual((await call('child', 'list')).value.tasks, [{ sessionId: 'term-child', commandGeneration: 2, ownerName: 'child' }])
  services.subagents = undefined
  assert.deepEqual((await call('main', 'list')).value.tasks, [{ sessionId: 'term-main', commandGeneration: 2, ownerName: 'main' }])
})

test('面板日志和控制传递实际所属 Agent；中断和关闭按动作区分', async () => {
  const { call, child, nested, calls } = fixture()
  assert.deepEqual((await call('main', 'logs', 'term-nested')).value, { output: 'tail', truncated: true, lossy: false })
  assert.equal((await call('main', 'interrupt', 'term-child')).ok, true)
  assert.equal((await call('child', 'close', 'term-child')).ok, true)
  assert.equal(calls[0][0], nested)
  assert.equal(calls[1][0], child)
  assert.deepEqual(calls, [[nested, 'term-nested'], [child, 'term-child', false], [child, 'term-child', true]])
})

test('跨树、子会话越权、过期归属和未知动作均不可读取日志或发送信号', async () => {
  const { call, calls, roots, child } = fixture()
  for (const action of ['logs', 'interrupt', 'close']) {
    assert.equal((await call('main', action, 'term-fork')).ok, false)
    assert.equal((await call('child', action, 'term-main')).ok, false)
    assert.equal((await call('child', action, 'term-nested')).ok, false)
  }
  assert.equal((await call('main', 'list')).ok, true)
  roots.delete(child)
  assert.equal((await call('main', 'close', 'term-child')).ok, false)
  assert.equal((await call('missing', 'close', 'term-main')).ok, false)
  assert.equal((await call('main', 'write', 'term-main')).ok, false)
  assert.deepEqual(calls, [])
})

test('拒绝旧命令代次的面板操作', async () => {
  const { call, calls } = fixture()
  for (const action of ['interrupt', 'close']) {
    assert.equal((await call('main', action, 'term-child', 1)).ok, false)
  }
  assert.deepEqual(calls, [])
})

test('面板将异步控制失败回传为 RPC 错误', async () => {
  const { call, api } = fixture()
  api.signal = async () => { throw new Error('cleanup failed') }
  const result = await call('main', 'close', 'term-child')
  assert.equal(result.ok, false)
  assert.equal(result.error.message, 'cleanup failed')
})
