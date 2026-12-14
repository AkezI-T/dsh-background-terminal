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
        idle: '空闲',
        unknown: '状态待确认',
        running: '运行中',
        starting: '启动中',
        stopping: '关闭中',
        exited: '结果未知',
        startupFailed: '启动失败',
        executionFailed: '执行失败',
        terminalExit: '终端退出码 {code}',
        commandExit: '命令退出码 {code}',
        noCommandCode: '未记录命令退出码',
        killed: '已终止',
        failed: '失败',
        completed: '已完成',
        reset: '已重置',
        cleanupFailed: '清理失败',
        confined: '沙箱内',
        unconfined: '无沙箱隔离',
        seconds: '{value}秒',
        minutes: '{value}分',
        hours: '{value}小时',
        justNow: '刚刚',
        minutesAgo: '{value}分钟前',
        hoursAgo: '{value}小时前',
        daysAgo: '{value}天前',
        output: '输出 {size}',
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
        idle: 'Idle',
        unknown: 'Unconfirmed',
        running: 'Running',
        starting: 'Starting',
        stopping: 'Stopping',
        exited: 'Unknown result',
        startupFailed: 'Startup failed',
        executionFailed: 'Failed',
        terminalExit: 'Shell exit {code}',
        commandExit: 'Command exit {code}',
        noCommandCode: 'No command exit code',
        killed: 'Terminated',
        failed: 'Failed',
        completed: 'Completed',
        reset: 'Reset',
        cleanupFailed: 'Cleanup failed',
        confined: 'Sandboxed',
        unconfined: 'Unsandboxed',
        seconds: '{value}s',
        minutes: '{value}m ',
        hours: '{value}h ',
        justNow: 'Just now',
        minutesAgo: '{value} min ago',
        hoursAgo: '{value} hr ago',
        daysAgo: '{value}d ago',
        output: 'Output {size}',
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
      if (task.phase === 'killed') return ['ended', 'killed']
      if (task.phase === 'failed') return ['ended', 'startupFailed']
      if (task.phase === 'exited') {
        // A successful shell exit cannot erase a known failure of the final command.
        const last = task.history.at(-1)
        if (last?.status === 'failed' || (Number.isInteger(task.exitCode) && task.exitCode !== 0)) {
          return ['ended', 'executionFailed']
        }
        return ['ended', task.exitCode === 0 ? 'completed' : 'exited']
      }
      if (task.phase === 'cleanup-failed') return ['unknown', 'cleanupFailed']
      if (task.phase === 'stopping') return ['active', 'stopping']
      if (task.phase !== 'running' || !task.ready) return ['active', 'starting']
      if (!task.commandStateTrustworthy) return ['unknown', 'unknown']
      return task.commandRunning ? ['active', 'running'] : ['idle', 'idle']
    }

    function duration(ms, t) {
      if (!Number.isFinite(ms)) return '—'
      const seconds = Math.floor(Math.max(0, ms) / 1000)
      const minutes = Math.floor(seconds / 60)
      const hours = Math.floor(minutes / 60)
      return (hours ? t('hours', { value: hours }) : '')
        + (minutes ? t('minutes', { value: minutes % 60 }) : '')
        + t('seconds', { value: seconds % 60 })
    }

    function relativeTime(ms, t) {
      const minutes = Math.floor(ms / 60000)
      if (minutes < 1) return t('justNow')
      if (minutes < 60) return t('minutesAgo', { value: minutes })
      if (minutes < 1440) return t('hoursAgo', { value: Math.floor(minutes / 60) })
      return t('daysAgo', { value: Math.floor(minutes / 1440) })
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

    function Task({ task, call, t, refresh, stale, sinceSync }) {
      const { sessionId, commandGeneration, enforcement, history } = task
      const [group, status] = state(task)
      const latest = history.at(-1)
      const elapsed = latest?.durationMs ?? task.elapsedMs
      const running = group !== 'ended' && (!latest || latest.status === 'running')
      const advance = (ms, active) => active && Number.isFinite(ms) ? ms + sinceSync : ms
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

      const ended = group === 'ended'
      const [showDetails, setShowDetails] = useState(false)
      const label = task.label || sessionId
      const badge = h('span', { className: `bt-state bt-${group}`, 'data-status': status }, t(status))
      const elapsedText = Number.isFinite(task.finishedAgoMs)
        ? relativeTime(task.finishedAgoMs + sinceSync, t)
        : duration(advance(elapsed, running), t)
      const heading = ended
        ? h('button', { type: 'button', className: 'bt-summary', 'aria-expanded': showDetails,
            onClick: () => setShowDetails(value => !value) },
          badge,
          h('strong', { title: label }, label),
          h('span', { className: 'bt-age' }, elapsedText),
          h('svg', { width: 14, height: 14, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': true },
            h('path', { d: 'M3 6l5 5 5-5', stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round', strokeLinejoin: 'round' })))
        : h('div', { className: 'bt-row' }, h('strong', { className: 'bt-grow', title: sessionId }, label), badge)
      const props = { className: ended ? 'bt-settled' : undefined }
      if (ended && !showDetails) return h('article', props, heading)

      return h('article', props, heading,
        h('div', { className: 'bt-row bt-meta' },
          h('b', null, task.ownerName), task.shellFlavor,
          h('span', { title: enforcement, className: confined ? '' : 'bt-unknown' },
            t(confined ? 'confined' : 'unconfined')),
          !ended && h('span', null, elapsedText),
          h('span', null, t('output', { size: size(task.outputBytes) })),
          ended && Number.isInteger(task.exitCode) && h('span', null, t('terminalExit', { code: task.exitCode })),
          Number.isInteger(latest?.exitCode) && h('span', null, t('commandExit', { code: latest.exitCode }))),
        history.length > 0 && h('details', null,
          h('summary', null, `${t('history')} · ${history.length}`),
          [...history].reverse().map(item => h('div', { className: 'bt-row', key: item.generation },
            h('span', { className: 'bt-grow' }, `#${item.generation} ${item.label || ''}`),
            t(ended && item.status === 'unknown' ? 'noCommandCode' : item.status),
            item.exitCode != null && t('exitCode', { code: item.exitCode }),
            duration(advance(item.durationMs, !ended && item.status === 'running'), t)))),
        h('div', { className: 'bt-row' },
          button(t(expanded ? 'hideLogs' : 'logs'), () => expand(!expanded), { 'aria-expanded': expanded }),
          h('span', { className: 'bt-grow' }),
          status === 'running' && button(t('interrupt'), () => act('interrupt'), { disabled }),
          closable && (!confirm || confirm.generation !== commandGeneration) && button(t('close'), () => setConfirm({ generation: commandGeneration }), { disabled })),
        closable && confirm && confirm.generation === commandGeneration && h('div', { className: 'bt-row bt-confirm' },
          h('span', { className: 'bt-grow' }, t('prompt')),
          button(t('cancel'), () => setConfirm(null)),
          button(t('confirm'), () => act('close'), { disabled, className: 'bt-danger' })),
        !ended && notice && (notice.error ? h('p', { role: 'alert' }, t('error', { reason: notice.error }))
          : h('p', { role: 'status' }, t(notice.key))),
        expanded && h(Log, { call, t, sessionId }))
    }

    function Panel({ call, t, dismiss, anchor, panelId, keyboard, motion, setOpen }) {
      const floating = useRef(null)
      const [snapshot, setSnapshot] = useState(null)
      const [clock, setClock] = useState(() => performance.now())
      const [error, setError] = useState(null)
      const [revision, refresh] = React.useReducer(n => n + 1, 0)

      // One monotonic clock for the entire panel; delayed ticks never accumulate drift.
      useEffect(() => {
        const tick = setInterval(() => setClock(performance.now()), 1000)
        return () => clearInterval(tick)
      }, [])

      React.useLayoutEffect(() => {
        const node = floating.current
        const trigger = anchor.current
        const doc = node.ownerDocument
        const win = doc.defaultView
        function position() {
          const rect = trigger.getBoundingClientRect()
          const gap = 8
          const top = rect.bottom + 6
          const left = Math.max(gap, Math.min(rect.right - node.offsetWidth, win.innerWidth - node.offsetWidth - gap))
          node.style.left = `${left}px`
          node.style.top = `${top}px`
          node.style.maxHeight = `min(72dvh, ${Math.max(0, win.innerHeight - top - gap)}px)`
        }
        function outside(event) {
          if (!trigger.contains(event.target) && !node.contains(event.target)) dismiss()
        }
        function escape(event) {
          if (event.key !== 'Escape' || event.defaultPrevented) return
          if (node.contains(doc.activeElement)) trigger.focus({ preventScroll: true })
          dismiss()
        }
        // The browser top layer avoids header clipping without making the chat inert.
        node.showPopover()
        position()
        if (!win.matchMedia('(prefers-reduced-motion: reduce)').matches) {
          // One reversible track: short latch release, straight travel, then a 2px detent.
          const slide = node.animate([
            { transform: 'translateY(-32px)', clipPath: 'inset(32px 0 0 round 16px)', opacity: 0 },
            { transform: 'translateY(-28px)', clipPath: 'inset(28px 0 0 round 16px)', opacity: 0.55, offset: 0.16 },
            { transform: 'translateY(2px)', clipPath: 'inset(0 round 16px)', opacity: 1, offset: 0.76 },
            { transform: 'translateY(0)', clipPath: 'inset(0 round 16px)', opacity: 1 },
          ], { duration: 220, easing: 'linear', fill: 'backwards' })
          motion.current = slide
          slide.onfinish = () => {
            if (slide.playbackRate < 0) setOpen(false)
          }
        }
        if (keyboard.current) node.focus({ preventScroll: true })
        win.addEventListener('resize', position)
        doc.addEventListener('pointerdown', outside, true)
        doc.addEventListener('focusin', outside)
        doc.addEventListener('keydown', escape)
        return () => {
          win.removeEventListener('resize', position)
          doc.removeEventListener('pointerdown', outside, true)
          doc.removeEventListener('focusin', outside)
          doc.removeEventListener('keydown', escape)
          if (motion.current) {
            motion.current.onfinish = null
            motion.current.cancel()
            motion.current = null
          }
          node.hidePopover()
        }
      }, [anchor, dismiss, keyboard, motion, setOpen])

      useEffect(() => {
        const request = new AbortController()
        const { signal } = request
        let timer
        async function load() {
          try {
            const result = await call('list', undefined, signal)
            if (signal.aborted) return
            setSnapshot({ tasks: result.tasks, at: performance.now() })
            setError(null)
            timer = setTimeout(load, 3000)
          } catch (err) {
            if (!signal.aborted) setError(err.message)
          }
        }
        load()
        return () => { clearTimeout(timer); request.abort() }
      }, [call, revision])

      const tasks = snapshot?.tasks
      const rows = tasks || []
      const sinceSync = snapshot && !error ? Math.max(0, clock - snapshot.at) : 0
      return h('div', { ref: floating, id: panelId, popover: 'manual', role: 'dialog', tabIndex: -1,
        className: 'bt-dialog', 'aria-label': t('title') },
        h('style', null, css),
        h('div', { className: 'bt-row bt-heading' },
          h('strong', { className: 'bt-grow' }, t('title'), ' · ', rows.length),
          button(t(error ? 'retry' : 'refresh'), refresh),
          button('×', dismiss, { 'aria-label': t('dismiss'), title: t('dismiss') })),
        error && h('p', { role: 'alert' }, t('error', { reason: error })),
        h('div', { className: 'bt-list' },
          !rows.length && !error && h('p', { role: 'status' },
            t(!tasks ? 'loading' : 'empty')),
          rows.map(task => h(Task, { key: task.sessionId, task, t, call, refresh, sinceSync, stale: !!error }))))
    }

    const css = `
      .bt-dialog {
        --line: var(--dsw-alias-border-l1);
        --muted: var(--dsw-alias-label-secondary);
        --surface: var(--dsw-alias-bg-layer-1);
        --warn: var(--dsw-alias-state-warn-primary);
        --danger: var(--dsw-alias-state-error-primary);
        position: fixed; inset: auto; margin: 0; padding: 12px; width: min(440px, calc(100vw - 16px));
        overflow: hidden; box-shadow: 0 8px 32px color-mix(in srgb, var(--dsw-alias-label-primary) 14%, transparent);
        border: 1px solid var(--line); border-radius: 16px; box-sizing: border-box;
        background: var(--dsw-alias-bg-overlay); color: var(--dsw-alias-label-primary);
        font-family: inherit; font-size: 13px; line-height: 1.5;
        text-align: left; white-space: normal; overflow-wrap: anywhere; user-select: text;
      }
      .bt-dialog:popover-open { display: flex; flex-direction: column; gap: 10px; }
      .bt-dialog::backdrop { pointer-events: none; background: transparent; }
      .bt-dialog .bt-row { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 10px; }
      .bt-dialog .bt-grow { flex: 1 1 10em; min-width: 0; }
      .bt-dialog .bt-heading strong { font-size: 16px; }
      .bt-dialog .bt-list { min-height: 0; overflow-y: auto; overscroll-behavior: contain; }
      .bt-dialog article { border-top: 1px solid var(--line); display: grid; grid-template-columns: minmax(0, 1fr); gap: 8px; padding: 14px 2px; }
      .bt-dialog button {
        font: inherit; color: inherit; background: var(--surface); border: 1px solid var(--line);
        padding: 4px 10px; border-radius: 8px; max-width: 100%; cursor: pointer;
      }
      .bt-dialog article.bt-settled { padding: 3px 0; }
      .bt-dialog .bt-summary {
        display: grid; grid-template-columns: auto minmax(0, 1fr) auto auto; align-items: center;
        gap: 8px; width: 100%; min-height: 34px; padding: 4px 3px; text-align: left;
        background: transparent; border: 0; white-space: nowrap;
      }
      .bt-summary strong { overflow: hidden; text-overflow: ellipsis; }
      .bt-summary :is(.bt-age, svg) { color: var(--muted); font-size: 12px; }
      .bt-summary[aria-expanded=true] svg { transform: rotate(180deg); }
      .bt-dialog .bt-settled > :last-child:not(.bt-summary) { margin-bottom: 8px; }
      .bt-dialog button:hover:enabled { background: var(--dsw-alias-bg-layer-2); }
      .bt-dialog button:disabled { opacity: .5; cursor: default; }
      .bt-dialog :focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: -2px; }
      .bt-dialog :is(.bt-meta, details) { color: var(--muted); font-size: 12px; font-variant-numeric: tabular-nums; }
      .bt-dialog summary { cursor: pointer; }
      .bt-dialog .bt-state { border-radius: 12px; padding: 2px 8px; background: var(--surface); font-size: 12px; }
      .bt-dialog .bt-active { color: var(--dsw-alias-state-success-primary); }
      .bt-dialog .bt-ended { color: var(--muted); }
      .bt-dialog .bt-ended[data-status=completed] { color: var(--dsw-alias-state-success-primary); }
      .bt-dialog .bt-ended[data-status=killed] { color: var(--warn); }
      .bt-dialog .bt-ended:is([data-status=startupFailed], [data-status=executionFailed]) { color: var(--danger); }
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
          const anchor = useRef(null)
          const keyboard = useRef(false)
          const timer = useRef(null)
          const panelId = React.useId()
          const cancelClose = React.useCallback(() => {
            clearTimeout(timer.current)
            timer.current = null
          }, [])
          const motion = useRef(null)
          const dismiss = React.useCallback(() => {
            cancelClose()
            const slide = motion.current
            if (!slide) return setOpen(false)
            if (slide.playbackRate >= 0) {
              slide.playbackRate = -1.3
              slide.play()
            }
          }, [cancelClose])
          function reveal() {
            cancelClose()
            const slide = motion.current
            if (slide && slide.playbackRate < 0) {
              slide.playbackRate = 1
              slide.play()
            }
            setOpen(true)
          }
          useEffect(() => cancelClose, [cancelClose, agentId])
          function enter(event) {
            if (event.pointerType === 'touch') return
            keyboard.current = false
            reveal()
          }
          function leave(event) {
            if (event.pointerType === 'touch') return
            cancelClose()
            // Allow the pointer to cross the small gap between trigger and popover.
            timer.current = setTimeout(dismiss, 160)
          }
          function activate(event) {
            keyboard.current = event.detail === 0
            if (open && keyboard.current) anchor.current.ownerDocument.getElementById(panelId)?.focus()
            reveal()
          }
          const call = React.useCallback(async (action, sessionId, signal, generation) => {
            const payload = { agentId, action }
            if (sessionId !== undefined) payload.sessionId = sessionId
            if (generation !== undefined) payload.generation = generation
            const result = await ctx.connection.rpc.call('/api', 'backgroundTerminal/panel', payload, signal)
            if (!result.ok) throw new Error(result.error.message)
            return result.value
          }, [agentId])
          return h('div', { style: { display: 'inline-flex' }, onPointerEnter: enter, onPointerLeave: leave },
            button(h('svg', { width: 17, height: 17, viewBox: '0 0 24 24', fill: 'none',
              stroke: 'currentColor', strokeWidth: 1.7, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true },
              h('rect', { x: 2, y: 4, width: 20, height: 16, rx: 3 }),
              h('path', { d: 'm6 9 3 3-3 3m6 0h5' })), activate, {
              ref: anchor, 'aria-controls': open ? panelId : undefined,
              title: t('title'), 'aria-label': t('title'), 'aria-haspopup': 'dialog', 'aria-expanded': open,
              style: { display: 'grid', placeItems: 'center', width: 28, height: 28, cursor: 'pointer',
                color: 'var(--dsw-alias-label-secondary)', border: 0, background: 'transparent' },
            }),
            open && h(Panel, { key: agentId, call, t, dismiss, anchor, panelId, keyboard, motion, setOpen }))
        }

        ctx.slots.inject(name, () => ctx.slots.register({ name, id, order: 5, label: () => t('title') }, Entry))
      },
    }
  },
})
