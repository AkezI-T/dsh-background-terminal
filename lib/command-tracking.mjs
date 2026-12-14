// 只保存元数据和清洗后字节区间；正文由已有日志环负责淘汰。
const HISTORY_LIMIT = 20

function offset(record) {
  return record.pump?.totalBytes() ?? 0
}

export function beginCommand(record, label, watch) {
  const entries = record.history ??= []
  if (entries.length === HISTORY_LIMIT) entries.shift()
  const entry = {
    generation: record.commandGeneration,
    label: typeof label === 'string' ? label.slice(0, 120) : '',
    status: 'queued', startedAt: null, finishedAt: null, exitCode: null,
    from: offset(record), to: null,
  }
  entries.push(entry)
  record.activeWatch = watch
  record.waitMatched = false
  record.matchedWatches = []
}

export function markSent(record) {
  const entry = record.history.at(-1)
  entry.from = offset(record)
  entry.startedAt = Date.now()
  entry.status = 'running'
}

export function finishCommand(record, status, exitCode = null, finishedAt = Date.now()) {
  const entry = record.history?.at(-1)
  if (!entry || entry.finishedAt !== null) return
  entry.to = offset(record)
  entry.finishedAt = finishedAt
  entry.status = status
  entry.exitCode = exitCode
  record.activeWatch?.dispose()
  record.activeWatch = undefined
}

export function historyOf(record, limit = HISTORY_LIMIT) {
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > HISTORY_LIMIT) {
    throw new Error('history must be an integer from 1 to 20')
  }
  const now = Date.now()
  return (record.history ?? []).slice(-limit).map(({ from, to, ...entry }) => ({
    ...entry,
    durationMs: entry.startedAt === null ? null : Math.max(0, (entry.finishedAt ?? now) - entry.startedAt),
    outputBytes: Math.max(0, (to ?? offset(record)) - from),
  }))
}

export function commandRange(record, generation) {
  if (generation === undefined) return {}
  const entry = record.history?.find(item => item.generation === generation)
  if (!entry) throw new Error('generation not retained in this terminal session')
  return { from: entry.from, to: entry.to ?? offset(record) }
}
