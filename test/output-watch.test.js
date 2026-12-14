import { test } from 'node:test'
import assert from 'node:assert/strict'

import { createOutputWatch, MAX_WATCH_CHARS, MAX_WATCH_ITEMS } from '../lib/output-watch.mjs'

test('跨块回退到重叠前缀；事件仅含指定文字和来源', () => {
  const events = []
  const monitor = createOutputWatch({ waitFor: 'ababac', watch: ['就绪🚀'] }, (event) => events.push(event))
  monitor.push('before ababa')
  monitor.push('')
  monitor.push('ba')
  assert.deepEqual(events, [])
  monitor.push('c 就')
  monitor.push('绪\ud83d')
  monitor.push('\ude80 after')
  assert.deepEqual(events, [
    { kind: 'wait', text: 'ababac', index: 0 },
    { kind: 'watch', text: '就绪🚀', index: 0 },
  ])
})

test('按字面量匹配；wait 与 watch 各触发一次，重复 watch 保留首次下标', () => {
  const events = []
  const options = { waitFor: 'A.*', watch: ['A.*', 'A.*', ' done '] }
  const monitor = createOutputWatch(options, (event) => events.push(event))
  monitor.push('ABC a.* done')
  assert.deepEqual(events, [])
  monitor.push('A.*A.* done done ')
  monitor.push('A.* done ')
  assert.deepEqual(events, [
    { kind: 'wait', text: 'A.*', index: 0 },
    { kind: 'watch', text: 'A.*', index: 0 },
    { kind: 'watch', text: ' done ', index: 2 },
  ])
})

test('释放立即停止同块内后续通知；新代次独立匹配', () => {
  const events = []
  const options = { watch: ['ok', 'end'] }
  const first = createOutputWatch(options, (event) => {
    events.push(event.text)
    first.dispose()
  })
  first.push('ok end')
  first.dispose()
  first.push('end')
  const next = createOutputWatch(options, (event) => events.push(event.text))
  next.push('ok')
  assert.deepEqual(events, ['ok', 'ok'])
})

test('限制条件数量与 UTF-16 长度，拒绝无效条件', () => {
  const create = (options) => createOutputWatch(options, () => assert.fail('unexpected event'))
  create({}).push('anything')
  const limit = 'a'.repeat(MAX_WATCH_CHARS)
  const watch = Array(MAX_WATCH_ITEMS).fill(limit)
  create({ waitFor: limit, watch }).push(limit.slice(1))
  assert.throws(() => create({ watch: [...watch, limit] }), RangeError)
  assert.throws(() => create({ watch: [limit + 'a'] }), RangeError)
  assert.throws(() => create({ waitFor: limit + 'a' }), RangeError)
  for (const value of ['', null, 1]) {
    assert.throws(() => create({ waitFor: value }), TypeError)
    assert.throws(() => create({ watch: [value] }), TypeError)
  }
  assert.throws(() => create({ watch: 'ready' }), TypeError)
})
