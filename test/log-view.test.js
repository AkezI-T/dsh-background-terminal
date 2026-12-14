import assert from 'node:assert/strict'
import { test } from 'node:test'

import { viewLog } from '../lib/log-view.mjs'
import { createPump } from '../lib/pump.mjs'
import { createCursor, read } from '../lib/reader.mjs'

function snapshot(pump, options) {
  return viewLog(pump, { maxOutputChars: 1000, ...options })
}

test('日志尾行保留 CRLF、空行与未结束行，重复快照不占用增量游标', () => {
  const pump = createPump()
  const cursor = createCursor()
  pump.appendRaw('head\r\n\r\n末行\r\n')
  read(pump, cursor, { budgetChars: 6 })
  const tail = snapshot(pump, { tailLines: 2 })
  assert.equal(tail.output, '\r\n末行\r\n')
  assert.equal(tail.omittedLines, 1)
  assert.equal(tail.truncated, true)
  assert.deepEqual(snapshot(pump, { tailLines: 2 }), tail)
  pump.appendRaw('新🙂')
  assert.equal(snapshot(pump, { tailLines: 1, maxOutputChars: 1 }).output, '🙂')
  assert.equal(cursor.offset, 6)
  assert.equal(read(pump, cursor, { budgetChars: 100 }).text, '\r\n末行\r\n新🙂')
})

test('只在尾行内匹配任一字面量，合并重叠上下文，严格限制命中行数', () => {
  const pump = createPump()
  pump.appendRaw('err-old\nerr-skip\n[.*] err\ninfo\nerr-new\nend\n')
  const options = { tailLines: 5, contains: ['[.*]', 'err'], contextLines: 1, maxMatches: 2 }
  const view = snapshot(pump, options)
  assert.equal(view.output, '[.*] err\ninfo\nerr-new\nend\n')
  assert.equal(view.matchedLines, 3)
  assert.equal(view.omittedMatches, 1)
  assert.equal(view.omittedLines, 2)
  assert.equal(view.truncated, true)
  assert.equal(snapshot(pump, { contains: ['[.*]'] }).output, '[.*] err\n')
  const miss = snapshot(pump, { contains: ['ERR'] })
  assert.equal(miss.output, '')
  assert.equal(miss.truncated, false)
  assert.deepEqual(JSON.parse(JSON.stringify(miss)), miss)
})

test('代次按清洗后字节隔离，非法 UTF-8 不改变右边界', () => {
  const pump = createPump()
  pump.appendRaw('上一次\n')
  const from = pump.totalBytes()
  pump.appendRaw('\x1b[31m红\x1b[0m')
  pump.appendRaw(Buffer.from([0xff]))
  pump.appendRaw('🙂x')
  const to = pump.totalBytes()
  pump.appendRaw('next')
  const view = snapshot(pump, { from, to })
  assert.equal(view.output, '红\uFFFD🙂x')
  assert.equal(view.gapBefore, null)
  const limited = snapshot(pump, { from, to, maxOutputChars: 2 })
  assert.equal(limited.output, '🙂x')
  assert.equal(limited.omittedChars, 2)
  assert.equal(limited.truncated, true)
  assert.equal(snapshot(pump, { from, to: from }).output, '')
})

test('环覆盖只统计代次区间内丢失的字节，完整覆盖时输出为空', () => {
  const pump = createPump({ maxBufferBytes: 4 })
  pump.appendRaw('0123456789')
  const partial = snapshot(pump, { from: 4, to: 8 })
  assert.equal(partial.output, '67')
  assert.equal(partial.lossy, true)
  assert.equal(partial.gapBefore, 2)
  const gone = snapshot(pump, { from: 1, to: 4 })
  assert.equal(gone.output, '')
  assert.equal(gone.gapBefore, 3)
  assert.equal(snapshot(pump, { from: 6 }).lossy, false)
})

test('只读 final 解码残缺尾部，增量读取仍能独立收尾', async () => {
  const pump = createPump()
  pump.appendRaw(Buffer.from('中').subarray(0, 2))
  assert.equal(snapshot(pump).output, '')
  await pump.flush()
  assert.equal(snapshot(pump, { final: true }).output, '\uFFFD')
  assert.equal(pump.consume(0, 100, { final: true }).text, '\uFFFD')
})

test('日志参数先校验数值区间、单行字面量和预算', () => {
  const pump = createPump()
  for (const invalid of [
    { from: -1 }, { from: 2, to: 1 }, { to: 1.5 }, { final: 1 },
    { tailLines: 0 }, { tailLines: 10_001 }, { contextLines: -1 }, { contextLines: 21 },
    { maxMatches: 0 }, { maxMatches: 1001 }, { maxOutputChars: 0 }, { maxOutputChars: undefined },
    { contains: 'x' }, { contains: [] }, { contains: [''] }, { contains: ['a\nb'] },
    { contains: Array(17).fill('x') }, { contains: ['x'.repeat(257)] },
  ]) assert.throws(() => snapshot(pump, invalid), TypeError)
})
