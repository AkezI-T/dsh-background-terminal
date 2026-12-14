/** 人工任务面板：只注册 Connection 的 owner 专属精确路由，工具仍按调用者隔离。 */
const ENDPOINT = 'backgroundTerminal/panel'

function rootOf(subagents, agent) {
  try {
    return subagents?.rootOf(agent)
  } catch {
    // 成员或其运行时已卸载，不能据此授予跨会话访问。
    return undefined
  }
}

function ownerName(subagents, agent) {
  try {
    return subagents?.namesOf(agent).self ?? agent.id
  } catch {
    return agent.id
  }
}

function* members(agents, subagents, current) {
  yield current
  if (rootOf(subagents, current) !== current) return
  for (const candidate of agents.list()) {
    if (candidate !== current && rootOf(subagents, candidate) === current) yield candidate
  }
}

async function dispatch(agents, subagents, api, payload) {
  const { agentId, action, sessionId } = payload ?? {}
  if (typeof agentId !== 'string' || !agentId || !['list', 'logs', 'interrupt', 'close'].includes(action)) {
    throw new Error('Invalid terminal panel request')
  }
  if (action !== 'list' && (typeof sessionId !== 'string' || !sessionId)) {
    throw new Error('Missing terminal session id')
  }
  const current = agents.get(agentId)
  if (!current) throw new Error('Agent session is unavailable')

  // 每次按在线 Agent 的真实树重新授权。日志和控制只使用该成员自己列出的终端。
  const tasks = []
  for (const owner of members(agents, subagents, current)) {
    const rows = api.list(owner)
    if (action === 'list') {
      const name = ownerName(subagents, owner)
      for (const row of rows) tasks.push({ ...row, ownerName: name })
    } else {
      const task = rows.find(row => row.sessionId === sessionId)
      if (!task) continue
      if (action === 'logs') return api.logs(owner, sessionId)
      if (!Number.isSafeInteger(payload.generation) || payload.generation !== task.commandGeneration) {
        throw new Error('Command changed; refresh the task list before taking action')
      }
      return api.signal(owner, sessionId, action === 'close')
    }
  }
  if (action === 'list') return { tasks }
  throw new Error('Terminal session is unavailable')
}

/** 由 Connection 将路由绑定到当前插件的生命周期；无 UI 的宿主可单独使用终端工具。 */
export function registerTaskPanel(ctx, api) {
  const connection = ctx.get?.('connection')
  const agents = ctx.get?.('agents')
  if (!connection || !agents) return

  // 精确 Fetch 路由在进入 handler 前由 Connection 强制校验 owner。
  // 这里承接客户端 connection.rpc.call 的请求封装，回传对应的 rpcId。
  return connection.fetch.register({
    path: `/api/${ENDPOINT}`,
    methods: ['POST'],
    requestBody: 'buffered',
    async fetch(request) {
      if (request.headers.get('content-type')?.split(';', 1)[0].trim().toLowerCase() !== 'application/json') {
        return new Response(null, { status: 415 })
      }
      const message = await request.json().catch(() => null)
      if (message?.type !== 'client-request' || message.method !== ENDPOINT || typeof message.rpcId !== 'string') {
        return new Response(null, { status: 400 })
      }
      const reply = result => Response.json({ type: 'server-response', rpcId: message.rpcId, result })
      try {
        request.signal.throwIfAborted()
        const value = await dispatch(agents, ctx.get('subagents'), api, message.payload)
        return reply({ ok: true, value })
      } catch (error) {
        const message = error instanceof Error ? error.message : 'Terminal panel request failed'
        return reply({ ok: false, error: { code: 'background-terminal/panel', message, details: {} } })
      }
    },
  })
}
