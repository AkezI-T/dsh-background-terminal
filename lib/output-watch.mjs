export const MAX_WATCH_ITEMS = 8
export const MAX_WATCH_CHARS = 256 // UTF-16 码元，waitFor 与每条 watch 共用此上限。

// KMP：跨块只保留已匹配的前缀长度，避免切片引用整块终端输出。
function compile(text, field) {
  if (typeof text !== 'string' || text.length === 0) {
    throw new TypeError(`background-terminal: ${field} must be a non-empty string`)
  }
  if (text.length > MAX_WATCH_CHARS) {
    throw new RangeError(`background-terminal: ${field} exceeds ${MAX_WATCH_CHARS} UTF-16 code units`)
  }

  const prefix = new Uint16Array(text.length)
  function advance(length, char) {
    while (length > 0 && text[length] !== char) length = prefix[length - 1]
    return text[length] === char ? length + 1 : 0
  }
  for (let i = 1; i < text.length; i += 1) prefix[i] = advance(prefix[i - 1], text[i])

  let matched = 0
  return (chunk) => {
    for (let i = 0; i < chunk.length; i += 1) {
      matched = advance(matched, chunk[i])
      if (matched === text.length) return true
    }
    return false
  }
}

/** 每个命令代次独立创建；push 接收输出泵清洗、解码后的文本。 */
export function createOutputWatch({ waitFor, watch = [] }, onEvent) {
  if (!Array.isArray(watch)) throw new TypeError('background-terminal: watch must be an array')
  if (watch.length > MAX_WATCH_ITEMS) {
    throw new RangeError(`background-terminal: watch supports at most ${MAX_WATCH_ITEMS} items`)
  }

  const pending = new Map()
  if (waitFor !== undefined) {
    pending.set({ kind: 'wait', text: waitFor, index: 0 }, compile(waitFor, 'waitFor'))
  }
  for (const [index, text] of watch.entries()) {
    if (typeof text === 'string' && watch.indexOf(text) < index) continue
    pending.set({ kind: 'watch', text, index }, compile(text, `watch[${index}]`))
  }

  return {
    push(text) {
      for (const [event, matches] of pending) {
        if (!matches(text)) continue
        // 回调可能同步再次推入文本，或直接释放本代次。
        pending.delete(event)
        onEvent(event)
      }
    },
    dispose() {
      pending.clear()
    },
  }
}
