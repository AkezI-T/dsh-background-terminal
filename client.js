window.__ModuleLoader__.load({
  id: 'dsh-background-terminal',
  factory(require) {
    const React = require('react')
    const { createElement: h, useEffect, useState, useRef } = React
    const name = 'conversation.session.header.utilities'
    const id = 'dsh-background-terminal'

    const messages = {
      zh: {
        title: '后台任务',
        dismiss: '关闭面板',
        refresh: '刷新',
        loading: '正在读取…',
        empty: '当前会话暂无后台任务。',
        noMatches: '没有符合筛选条件的任务。',
        allOwners: '全部成员',
        allStates: '全部状态',
        active: '活动中',
        idle: '空闲',
        ended: '已结束',
        unknown: '状态待确认',
        running: '运行中',
        starting: '启动中',
        stopping: '关闭中',
        exited: '已退出',
        killed: '已终止',
        failed: '失败',
        completed: '已完成',
        reset: '已重置',
        cleanupFailed: '清理失败',
        confined: '沙箱内',
        unconfined: '无沙箱隔离',
        elapsed: '耗时 {time}',
        output: '输出 {size}',
        lastOutput: '{time} 前有输出',
        exitCode: '退出码 {code}',
        history: '命令记录',
        logs: '只读日志',
        hideLogs: '收起日志',
        emptyLog: '暂无输出。',
        truncated: '仅显示最近的部分输出。',
        lossy: '较早的输出已被覆盖。',
        interrupt: '中断命令',
        close: '关闭终端',
        confirm: '确认关闭',
        prompt: '关闭此终端将终止其中的进程。',
        cancel: '取消',
        retry: '重试',
        sent: '已发送中断请求，请查看任务状态。',
        closing: '已请求关闭终端。',
        error: '请求失败：{reason}',
        queued: '排队中',
      },
      en: {
        title: 'Background tasks',
        dismiss: 'Dismiss panel',
        refresh: 'Refresh',
        loading: 'Loading…',
        empty: 'No background tasks in this session.',
        noMatches: 'No tasks match these filters.',
        allOwners: 'All members',
        allStates: 'All states',
        active: 'Active',
        idle: 'Idle',
        ended: 'Ended',
        unknown: 'Unconfirmed',
        running: 'Running',
        starting: 'Starting',
        stopping: 'Stopping',
        exited: 'Exited',
        killed: 'Terminated',
        failed: 'Failed',
        completed: 'Completed',
        reset: 'Reset',
        cleanupFailed: 'Cleanup failed',
        confined: 'Sandboxed',
        unconfined: 'Unsandboxed',
        elapsed: 'Elapsed {time}',
        output: 'Output {size}',
        lastOutput: 'Output {time} ago',
        exitCode: 'Exit {code}',
        history: 'Command history',
        logs: 'Read-only log',
        hideLogs: 'Hide log',
        emptyLog: 'No output yet.',
        truncated: 'Only the latest output is shown.',
        lossy: 'Older output has been overwritten.',
        interrupt: 'Interrupt',
        close: 'Close shell',
        confirm: 'Confirm close',
        prompt: 'Closing this shell will stop processes running in it.',
        cancel: 'Cancel',
        retry: 'Retry',
        sent: 'Interrupt requested. Check the task status.',
        closing: 'Shell closure requested.',
        error: 'Request failed: {reason}',
        queued: 'Queued',
      },
    }

    function state(task) {
      if (['exited', 'killed', 'failed'].includes(task.phase)) return ['ended', task.phase]
      if (task.phase === 'cleanup-failed') return ['unknown', 'cleanupFailed']
      if (task.phase === 'stopping') return ['active', 'stopping']
      if (task.phase !== 'running' || !task.ready) return ['active', 'starting']
      if (!task.commandStateTrustworthy) return ['unknown', 'unknown']
      return task.commandRunning ? ['active', 'running'] : ['idle', 'idle']
    }

    function duration(ms) {
      if (!Number.isFinite(ms)) return '—'
      const seconds = Math.floor(ms / 1000)
      const hours = Math.floor(seconds / 3600)
      return [hours, Math.floor(seconds / 60) % 60, seconds % 60]
        .map(n => String(n).padStart(2, '0')).join(':')
    }

    function size(bytes) {
      if (bytes < 1024) return `${bytes} B`
      if (bytes < 1024 ** 2) return `${(bytes / 1024).toFixed(1)} KiB`
      return `${(bytes / 1024 ** 2).toFixed(1)} MiB`
    }

    function button(label, onClick, props) {
      return h('button', { type: 'button', onClick, ...props }, label)
    }

    // A log is a snapshot. Keep it still while the reader scrolls or selects text.
    function Log({ call, t, sessionId }) {
      const [log, setLog] = useState(null)
      const [revision, refresh] = React.useReducer(n => n + 1, 0)
      const output = useRef(null)
      useEffect(() => {
        const request = new AbortController()
        const { signal } = request
        setLog(null)
        call('logs', sessionId, signal).then(
          value => { if (!signal.aborted) setLog(value) },
          err => { if (!signal.aborted) setLog({ error: err.message }) },
        )
        return () => request.abort()
      }, [call, sessionId, revision])
      useEffect(() => {
        if (output.current) output.current.scrollTop = output.current.scrollHeight
      }, [log])
      if (!log) return h('p', null, t('loading'))
      return h('div', { className: 'bt-log' },
        h('div', { className: 'bt-row' },
          h('span', { className: 'bt-grow' }, t('logs')), button(t('refresh'), refresh)),
        log.error ? h('p', { role: 'alert' }, t('error', { reason: log.error })) : null,
        log.lossy && h('p', null, t('lossy')),
        log.truncated && h('p', null, t('truncated')),
        !log.error && h('pre', { ref: output, tabIndex: 0 }, log.output || t('emptyLog')))
    }

    function Task({ task, call, t, refresh, stale }) {
      const { sessionId, commandGeneration, enforcement, history } = task
      const [group, status] = state(task)
      const [expanded, expand] = useState(false)
      const [confirm, setConfirm] = useState(null)
      const [busy, setBusy] = useState(false)
      const [notice, setNotice] = useState(null)
      const confined = enforcement === 'confined'
      const closable = group !== 'ended' && status !== 'stopping'
      const disabled = stale || busy

      async function act(action) {
        setConfirm(null)
        setBusy(true)
        setNotice(null)
        try {
          await call(action, sessionId, undefined, commandGeneration)
          setNotice({ key: action === 'close' ? 'closing' : 'sent' })
        } catch (err) {
          setNotice({ error: err.message })
        } finally {
          setBusy(false)
          refresh()
        }
      }

      return h('article', null,
        h('div', { className: 'bt-row' },
          h('strong', { className: 'bt-grow', title: sessionId }, task.label || sessionId),
          h('span', { className: `bt-state bt-${group}` }, t(status))),
        h('div', { className: 'bt-row bt-meta' },
          h('b', null, task.ownerName), task.shellFlavor,
          h('span', { title: enforcement, className: confined ? '' : 'bt-unknown' },
            t(confined ? 'confined' : 'unconfined')),
          h('span', null, t('elapsed', { time: duration(task.elapsedMs) })),
          h('span', null, t('output', { size: size(task.outputBytes) })),
          Number.isFinite(task.lastOutputAgoMs) && h('span', null, t('lastOutput', { time: duration(task.lastOutputAgoMs) })),
          task.commandStateTrustworthy && !task.commandRunning && task.lastCommandExitCode != null &&
            h('span', null, t('exitCode', { code: task.lastCommandExitCode }))),
        history.length > 0 && h('details', null,
          h('summary', null, `${t('history')} · ${history.length}`),
          [...history].reverse().map(item => h('div', { className: 'bt-row', key: item.generation },
            h('span', { className: 'bt-grow' }, `#${item.generation} ${item.label || ''}`),
            t(item.status), item.exitCode != null && t('exitCode', { code: item.exitCode }), duration(item.durationMs)))),
        h('div', { className: 'bt-row' },
          button(t(expanded ? 'hideLogs' : 'logs'), () => expand(!expanded), { 'aria-expanded': expanded }),
          h('span', { className: 'bt-grow' }),
          status === 'running' && button(t('interrupt'), () => act('interrupt'), { disabled }),
          closable && (!confirm || confirm.generation !== commandGeneration) && button(t('close'), () => setConfirm({ generation: commandGeneration }), { disabled })),
        closable && confirm && confirm.generation === commandGeneration && h('div', { className: 'bt-row bt-confirm' },
          h('span', { className: 'bt-grow' }, t('prompt')),
          button(t('cancel'), () => setConfirm(null)),
          button(t('confirm'), () => act('close'), { disabled, className: 'bt-danger' })),
        notice && (notice.error ? h('p', { role: 'alert' }, t('error', { reason: notice.error }))
          : h('p', { role: 'status' }, t(notice.key))),
        expanded && h(Log, { call, t, sessionId }))
    }

    function Panel({ call, t, dismiss }) {
      const dialog = useRef(null)
      const [tasks, setTasks] = useState(null)
      const [error, setError] = useState(null)
      const [owner, setOwner] = useState('')
      const [filter, setFilter] = useState('')
      const [revision, refresh] = React.useReducer(n => n + 1, 0)

      React.useLayoutEffect(() => {
        const node = dialog.current
        node.showModal()
        return () => node.close()
      }, [])

      useEffect(() => {
        const request = new AbortController()
        const { signal } = request
        let timer
        async function load() {
          try {
            const result = await call('list', undefined, signal)
            if (signal.aborted) return
            setTasks(result.tasks)
            setError(null)
            timer = setTimeout(load, 3000)
          } catch (err) {
            if (!signal.aborted) setError(err.message)
          }
        }
        load()
        return () => { clearTimeout(timer); request.abort() }
      }, [call, revision])

      const rows = tasks || []
      const owners = [...new Set(rows.map(task => task.ownerName))].sort()
      const visible = rows.filter(task => (!owner || task.ownerName === owner)
        && (!filter || state(task)[0] === filter))
      if (owner && !owners.includes(owner)) owners.push(owner)
      function select(label, value, update, options) {
        return h('select', { 'aria-label': t(label), value, onChange: e => update(e.target.value) },
          h('option', { value: '' }, t(label)),
          options.map(key => h('option', { key, value: key }, label === 'allStates' ? t(key) : key)))
      }

      return h('dialog', { ref: dialog, className: 'bt-dialog', 'aria-label': t('title'), onCancel: dismiss },
        h('style', null, css),
        h('div', { className: 'bt-row bt-heading' },
          h('strong', { className: 'bt-grow' }, t('title'), ' · ', visible.length),
          button(t(error ? 'retry' : 'refresh'), refresh),
          button('×', dismiss, { 'aria-label': t('dismiss'), title: t('dismiss') })),
        h('div', { className: 'bt-row bt-filters' },
          select('allOwners', owner, setOwner, owners),
          select('allStates', filter, setFilter, ['active', 'idle', 'unknown', 'ended'])),
        error && h('p', { role: 'alert' }, t('error', { reason: error })),
        h('div', { className: 'bt-list' },
          !visible.length && !error && h('p', { role: 'status' },
            t(!tasks ? 'loading' : rows.length ? 'noMatches' : 'empty')),
          visible.map(task => h(Task, { key: task.sessionId, task, t, call, refresh, stale: !!error }))))
    }

    const css = `
      .bt-dialog {
        --line: var(--dsw-alias-border-l1);
        --muted: var(--dsw-alias-label-secondary);
        --surface: var(--dsw-alias-bg-layer-1);
        --warn: var(--dsw-alias-state-warn-primary);
        --danger: var(--dsw-alias-state-error-primary);
        margin: auto; padding: 16px; width: min(680px, 94vw); max-height: 86dvh;
        border: 1px solid var(--line); border-radius: 16px; box-sizing: border-box;
        background: var(--dsw-alias-bg-overlay); color: var(--dsw-alias-label-primary);
        font-family: inherit; font-size: 13px; line-height: 1.5;
        text-align: left; white-space: normal; overflow-wrap: anywhere; user-select: text;
      }
      .bt-dialog[open] { display: flex; flex-direction: column; gap: 12px; }
      .bt-dialog::backdrop { background: color-mix(in srgb, var(--muted) 28%, transparent); }
      .bt-dialog .bt-row { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 10px; }
      .bt-dialog .bt-grow { flex: 1 1 10em; min-width: 0; }
      .bt-dialog .bt-heading strong { font-size: 16px; }
      .bt-dialog .bt-list { overflow-y: auto; overscroll-behavior: contain; }
      .bt-dialog article { border-top: 1px solid var(--line); display: grid; grid-template-columns: minmax(0, 1fr); gap: 8px; padding: 14px 2px; }
      .bt-dialog :is(button, select) {
        font: inherit; color: inherit; background: var(--surface); border: 1px solid var(--line);
        padding: 4px 10px; border-radius: 8px; max-width: 100%; cursor: pointer;
      }
      .bt-dialog select { flex: 1 1 10em; min-width: 0; }
      .bt-dialog button:hover:enabled { background: var(--dsw-alias-bg-layer-2); }
      .bt-dialog button:disabled { opacity: .5; cursor: default; }
      .bt-dialog :focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: -2px; }
      .bt-dialog :is(.bt-meta, details) { color: var(--muted); font-size: 12px; font-variant-numeric: tabular-nums; }
      .bt-dialog summary { cursor: pointer; }
      .bt-dialog .bt-state { border-radius: 12px; padding: 2px 8px; background: var(--surface); font-size: 12px; }
      .bt-dialog .bt-active { color: var(--dsw-alias-state-success-primary); }
      .bt-dialog .bt-ended { color: var(--muted); }
      .bt-dialog .bt-unknown { color: var(--warn); }
      .bt-dialog :is(.bt-danger, [role=alert]) { color: var(--danger); }
      .bt-dialog p { margin: 6px 0; }
      .bt-dialog .bt-log { background: var(--dsw-alias-bg-base); border-radius: 10px; padding: 10px; }
      .bt-dialog pre { max-height: 32dvh; overflow: auto; margin: 8px 0 0; white-space: pre-wrap; font: 12px/1.6 monospace; }
    `

    return {
      inject: ['slots', 'locale', 'connection'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(id, messages))
        const t = ctx.locale.bind(id)
        const subscribe = fn => ctx.locale.subscribe(fn)
        const snapshot = () => ctx.locale.getSnapshot()

        function Entry({ sessionId: agentId }) {
          React.useSyncExternalStore(subscribe, snapshot)
          const [open, setOpen] = useState(false)
          const call = React.useCallback(async (action, sessionId, signal, generation) => {
            const payload = { agentId, action }
            if (sessionId !== undefined) payload.sessionId = sessionId
            if (generation !== undefined) payload.generation = generation
            const result = await ctx.connection.rpc.call('/api', 'backgroundTerminal/panel', payload, signal)
            if (!result.ok) throw new Error(result.error.message)
            return result.value
          }, [agentId])
          return h(React.Fragment, null,
            button(h('svg', { width: 17, height: 17, viewBox: '0 0 24 24', fill: 'none',
              stroke: 'currentColor', strokeWidth: 1.7, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true },
              h('rect', { x: 2, y: 4, width: 20, height: 16, rx: 3 }),
              h('path', { d: 'm6 9 3 3-3 3m6 0h5' })), () => setOpen(true), {
              title: t('title'), 'aria-label': t('title'), 'aria-haspopup': 'dialog', 'aria-expanded': open,
              style: { display: 'grid', placeItems: 'center', width: 28, height: 28, cursor: 'pointer',
                color: 'var(--dsw-alias-label-secondary)', border: 0, background: 'transparent' },
            }),
            open && h(Panel, { key: agentId, call, t, dismiss: () => setOpen(false) }))
        }

        ctx.slots.inject(name, () => ctx.slots.register({ name, id, order: 5, label: () => t('title') }, Entry))
      },
    }
  },
})
