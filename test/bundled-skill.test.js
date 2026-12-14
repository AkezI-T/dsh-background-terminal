import test from 'node:test'
import assert from 'node:assert/strict'

import { loadBundledSkill, parseSkillManifest } from '../lib/bundled-skill.mjs'
import { apply } from '../lib/index.js'

const SAMPLE = [
  '---',
  'name: demo-skill',
  'description: >-',
  '  第一行',
  '  第二行',
  'whenToUse: >-',
  '  什么时候用',
  'metadata:',
  '  version: "1.0.0"',
  '---',
  '',
  '# 标题',
  '',
  '正文。',
].join('\n')

test('K1 解析 name / description / whenToUse（折叠块标量合并为一行）', () => {
  const manifest = parseSkillManifest(SAMPLE)
  assert.equal(manifest.name, 'demo-skill')
  assert.equal(manifest.description, '第一行 第二行')
  assert.equal(manifest.whenToUse, '什么时候用')
})

test('K2 content 不包含 frontmatter', () => {
  const manifest = parseSkillManifest(SAMPLE)
  assert.ok(!manifest.content.includes('---'))
  assert.ok(manifest.content.includes('# 标题'))
  assert.ok(manifest.content.includes('正文。'))
})

test('K3 字面块标量（|）保留换行', () => {
  const raw = '---\nname: x\ndescription: |\n  一行\n  二行\n---\n正文\n'
  assert.equal(parseSkillManifest(raw).description, '一行\n二行')
})

test('K4 缺 description 或缺 name 要抛错（不能注册一个没有描述的技能）', () => {
  assert.throws(() => parseSkillManifest('---\nname: x\n---\n正文'), /description/)
  assert.throws(() => parseSkillManifest('---\ndescription: y\n---\n正文'), /name/)
})

test('K5 没有 frontmatter 要抛错', () => {
  assert.throws(() => parseSkillManifest('# 只有正文'), /frontmatter/)
  assert.throws(() => parseSkillManifest(''), /empty/)
})

test('K6 随包技能可加载：name 与目录一致、正文非空、资源目录指向技能目录', () => {
  const skill = loadBundledSkill()
  assert.equal(skill.name, 'background-terminal')
  assert.ok(skill.description.length > 20)
  assert.ok(skill.content.includes('# 后台终端'))
  assert.equal(skill.resourceBase.kind, 'directory')
  assert.ok(skill.path.endsWith('SKILL.md'))
  assert.ok(skill.path.includes('skills'), '路径应指向随包的技能文件，而不是用户目录')
})

const TEST_SHELL = 'C:\\Program Files\\PowerShell\\7\\pwsh.exe'

function makeMountCtx(overrides = {}) {
  const tools = new Map()
  const effects = []
  const ctx = {
    tools: {
      register(def) {
        tools.set(def.name, def)
        return () => tools.delete(def.name)
      },
    },
    subprocess: { spawnTerminal() { throw new Error('unexpected spawn') } },
    sandboxPolicy: {
      defaultMode: 'workspace-write',
      resolve: () => ({ mode: 'workspace-write', workspaceRoot: 'F:/ws' }),
    },
    sessionProjections: { stateOf: () => 'workspace-write' },
    jobs: { start() { throw new Error('unexpected job') } },
    get: () => undefined,
    effect(fn) {
      const dispose = fn()
      if (typeof dispose === 'function') effects.push(dispose)
    },
    ...overrides,
  }
  return {
    ctx,
    tools,
    async teardown() {
      for (const fn of effects.splice(0).reverse()) await fn()
    },
  }
}

test('K7 apply 走 ctx.inject 可选注入：skills 晚于插件就绪也能补注册，子作用域卸载即注销', async () => {
  let pendingInject = null
  const registered = new Map()
  const childCleanups = []
  const h = makeMountCtx({
    inject(deps, callback) {
      assert.deepEqual(deps, ['skills'])
      pendingInject = callback
    },
  })

  apply(h.ctx, { shellPath: TEST_SHELL, shellDialect: 'pwsh', ptyBackend: 'host' })
  assert.equal(h.tools.size, 5, 'skills 未就绪时五个终端工具先行注册')
  assert.equal(registered.size, 0)
  assert.equal(typeof pendingInject, 'function')

  // 模拟 skills 服务稍后挂载
  pendingInject({
    skills: {
      register(entry) {
        registered.set(entry.name, entry)
        return () => registered.delete(entry.name)
      },
    },
    get: () => undefined,
    effect(fn) {
      const dispose = fn()
      if (typeof dispose === 'function') childCleanups.push(dispose)
    },
  })

  assert.equal(registered.size, 1)
  const entry = registered.get('background-terminal')
  assert.equal(entry.source, 'plugin:dsh-background-terminal')
  assert.ok(entry.content.includes('# 后台终端'))

  // 模拟 skills 子作用域单独卸载
  for (const fn of childCleanups.splice(0).reverse()) fn()
  assert.equal(registered.size, 0)
  await h.teardown()
})

test('K8 无 ctx.inject 的最小宿主桩仍可经 ctx.get 注册并在插件卸载时清理；注册抛错不影响五个工具', async () => {
  const registered = new Map()
  const h1 = makeMountCtx({
    get(name) {
      if (name === 'skills') {
        return {
          register(entry) {
            registered.set(entry.name, entry)
            return () => registered.delete(entry.name)
          },
        }
      }
      return undefined
    },
  })
  apply(h1.ctx, { shellPath: TEST_SHELL, shellDialect: 'pwsh', ptyBackend: 'host' })
  assert.equal(registered.has('background-terminal'), true)
  await h1.teardown()
  assert.equal(registered.size, 0)

  const warnings = []
  const h2 = makeMountCtx({
    inject(_deps, callback) {
      callback({
        skills: { register() { throw new Error('boom') } },
        get: (name) => (name === 'logger' ? { warn: (msg) => warnings.push(msg) } : undefined),
      })
    },
  })
  apply(h2.ctx, { shellPath: TEST_SHELL, shellDialect: 'pwsh', ptyBackend: 'host' })
  assert.equal(h2.tools.size, 5)
  assert.equal(warnings.length, 1)
  assert.match(warnings[0], /boom/)
  await h2.teardown()
})
