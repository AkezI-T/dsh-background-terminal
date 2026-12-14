/** 只读日志视图：在保留区间内先取尾行，再按字面量选行，最后限制输出码点数。 */

function checkInteger(name, value, min, max = Number.MAX_SAFE_INTEGER) {
  if (!Number.isSafeInteger(value) || value < min || value > max) {
    throw new TypeError(`background-terminal: ${name} must be an integer in [${min}, ${max}]`)
  }
}

function checkTerms(contains) {
  if (!Array.isArray(contains) || !contains.length || contains.length > 16) {
    throw new TypeError('background-terminal: contains must be an array of 1 to 16 strings')
  }
  for (const term of contains) {
    if (typeof term !== 'string' || !term.length || term.length > 256 || /[\r\n]/.test(term)) {
      throw new TypeError('background-terminal: contains expects single-line literals of length 1 to 256')
    }
  }
}

function selectLines(lines, start, contains, contextLines, maxMatches) {
  if (!contains) return { text: lines.slice(start).join(''), matchedLines: 0, omittedMatches: 0, omittedLines: start }

  // 倒序取最近的命中行；多项同时命中一行只计一次。
  const hits = []
  let matchedLines = 0
  let floor = start
  for (let i = lines.length - 1; i >= start; i -= 1) {
    if (!contains.some(term => lines[i].includes(term))) continue
    matchedLines += 1
    if (matchedLines <= maxMatches) hits.push(i)
    // 限额外的命中行也不能借上下文重新进入输出。
    else if (matchedLines === maxMatches + 1) floor = i + 1
  }

  const selected = []
  let next = floor
  for (const hit of hits.reverse()) {
    const end = Math.min(lines.length, hit + contextLines + 1)
    for (let i = Math.max(next, hit - contextLines); i < end; i += 1) selected.push(lines[i])
    next = end
  }
  return {
    text: selected.join(''),
    matchedLines,
    omittedMatches: matchedLines - hits.length,
    omittedLines: lines.length - selected.length,
  }
}

/**
 * from/to 是清洗后的绝对字节偏移，区间左闭右开。
 * matchedLines 是尾行范围内的命中数；omittedMatches 只统计命中上限排除的行。
 * omittedLines 统计行筛选阶段排除的行，omittedChars 单独统计最后被字符预算裁掉的码点。
 */
export function viewLog(pump, {
  from = 0, to, final = false, tailLines, contains, contextLines = 0, maxMatches = 100, maxOutputChars,
}) {
  checkInteger('from', from, 0)
  if (to !== undefined) checkInteger('to', to, from)
  if (typeof final !== 'boolean') throw new TypeError('background-terminal: final must be a boolean')
  if (tailLines !== undefined) checkInteger('tailLines', tailLines, 1, 10_000)
  if (contains !== undefined) checkTerms(contains)
  checkInteger('contextLines', contextLines, 0, 20)
  checkInteger('maxMatches', maxMatches, 1, 1000)
  checkInteger('maxOutputChars', maxOutputChars, 1)

  const { bytes, fromOffset } = pump.peekBytes(from, to)
  // 整个区间已被覆盖时，只计区间内丢失的字节。
  const gap = Math.max(0, Math.min(to ?? fromOffset, fromOffset) - from)
  const decoder = new TextDecoder('utf-8', { ignoreBOM: true })
  const text = decoder.decode(bytes, { stream: !final })
  // 换行归属于前一行：保留 CRLF 和空行，末尾换行不会产生额外的空行。
  const lines = text ? text.split(/(?<=\n)/) : []
  const start = Math.max(0, lines.length - (tailLines ?? lines.length))
  const selected = selectLines(lines, start, contains, contextLines, maxMatches)
  let output = selected.text
  let omittedChars = 0
  if (output.length > maxOutputChars) {
    const chars = Array.from(output)
    omittedChars = Math.max(0, chars.length - maxOutputChars)
    output = chars.slice(omittedChars).join('')
  }
  return {
    output,
    truncated: start > 0 || selected.omittedMatches > 0 || omittedChars > 0,
    lossy: gap > 0,
    gapBefore: gap || null,
    matchedLines: selected.matchedLines,
    omittedMatches: selected.omittedMatches,
    omittedLines: selected.omittedLines,
    omittedChars,
  }
}
