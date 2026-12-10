import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { assert, mockHost, mount, mountWorker, test } from 'orca/testing'
import { scanSkillMap } from './inventory'
import { buildMatrix, countByAi, filterMatrix, linesToPaths, normalizeExtra, type MatrixSnapshot } from './matrix'
import * as panel from './panel'
import * as main from './worker'

async function skill(root: string, name: string): Promise<void> {
  await mkdir(join(root, name), { recursive: true })
  await writeFile(join(root, name, 'SKILL.md'), `---\nname: ${name}\ndescription: about ${name}\n---\nbody`)
}

/** A fake home with the skill folders of all three AIs, a Claude plugin and one project. */
async function fakeHome(): Promise<{ home: string; project: string }> {
  const home = await mkdtemp(join(tmpdir(), 'skill-map-'))
  const project = join(home, 'work', 'shop')
  await skill(join(home, '.claude', 'skills'), 'alpha')
  await skill(join(home, '.claude', 'skills', 'synced', 'abc-123'), 'deep')
  await skill(join(home, '.claude', 'skills', '.trash', 'old'), 'trashed')
  await skill(join(home, '.codex', 'skills'), 'codexy')
  await skill(join(home, '.codex', 'skills', '.system'), 'imagegen')
  await skill(join(home, '.agents', 'skills'), 'alpha')
  await skill(join(home, '.gemini', 'config', 'skills'), 'alpha')
  await skill(join(home, '.gemini', 'config', 'plugins', 'gdocs', 'skills'), 'gdocs')
  const plugins = join(home, '.claude', 'plugins')
  await skill(join(plugins, 'cache', 'm', 'good', 'skills'), 'tool')
  await skill(join(plugins, 'cache', 'm', 'off', 'skills'), 'hidden')
  await writeFile(join(plugins, 'installed_plugins.json'), JSON.stringify({ plugins: { 'good@m': [{ installPath: join(plugins, 'cache', 'm', 'good') }], 'off@m': [{ installPath: join(plugins, 'cache', 'm', 'off') }] } }))
  await writeFile(join(home, '.claude', 'settings.json'), JSON.stringify({ enabledPlugins: { 'good@m': true } }))
  const syncedPlugin = join(plugins, 'synced', 'acct', 'p1')
  await skill(join(syncedPlugin, 'skills'), 'synced-tool')
  await mkdir(join(syncedPlugin, '.claude-plugin'), { recursive: true })
  await writeFile(join(syncedPlugin, '.claude-plugin', 'plugin.json'), JSON.stringify({ name: 'team-skills' }))
  await skill(join(plugins, 'synced', 'acct', 'no-manifest', 'skills'), 'stray')
  await skill(join(project, '.agents', 'skills'), 'handoff')
  await skill(join(project, '.claude', 'skills'), 'local')
  const worktree = join(project, '.claude', 'worktrees', 'copy')
  await skill(join(worktree, '.agents', 'skills'), 'handoff')
  // The home folder (spelled with other slashes) and a worktree are registered too: neither adds a project.
  await writeFile(join(home, '.claude.json'), JSON.stringify({ projects: { [project]: {}, [home.replace(/\\/g, '/')]: {}, [worktree]: {} } }))
  return { home, project }
}

test('builds one row per skill name with the origins of each AI', () => {
  const rows = buildMatrix([
    { source: { ais: ['claude'], dir: '/a', origin: 'user' }, names: ['x', 'y'] },
    { source: { ais: ['codex', 'gemini'], dir: '/b', origin: 'project:p' }, names: ['x'] },
    { source: { ais: ['claude'], dir: '/c', origin: 'user' }, names: ['x'] }
  ])
  assert.deepEqual(rows.map((r) => r.name), ['x', 'y'])
  assert.deepEqual(rows[0].ais, { claude: ['user'], codex: ['project:p'], gemini: ['project:p'] })
  assert.deepEqual(countByAi(rows), { claude: 2, codex: 1, gemini: 1 })
  assert.deepEqual(filterMatrix(rows, 'shared', '').map((r) => r.name), ['x'])
  assert.deepEqual(filterMatrix(rows, 'partial', '').map((r) => r.name), ['y'])
  assert.deepEqual(filterMatrix(rows, 'only:claude', '').map((r) => r.name), ['y'])
  assert.deepEqual(filterMatrix(rows, 'only:nobody', ''), [])
  assert.deepEqual(filterMatrix(rows, 'all', 'Y').map((r) => r.name), ['y'])
})

test('extra folders from the panel: absolute paths only, trimmed, capped, no duplicates', () => {
  const many = Array.from({ length: 20 }, (_, i) => `C:\\skills\\${i}`)
  const out = normalizeExtra({ claude: [' C:\\a ', 'C:\\a', 'relative\\b', '/x/y', 3, 'a\0b'], codex: many, gemini: 'nope', other: ['/z'] })
  assert.deepEqual(out.claude, ['C:\\a', '/x/y'])
  assert.equal(out.codex.length, 10)
  assert.deepEqual(out.gemini, [])
  assert.deepEqual(normalizeExtra(null), { claude: [], codex: [], gemini: [] })
  assert.deepEqual(linesToPaths(' C:\\a \r\n\n/b\n'), ['C:\\a', '/b'])
})

test('scans the folders each AI reads: user, synced, plugins, system, shared, projects and extra folders', async () => {
  const { home } = await fakeHome()
  const extra = join(home, 'mine')
  await skill(extra, 'custom-one')
  try {
    const map = await scanSkillMap(home, { claude: [], codex: [], gemini: [extra] })
    const row = (name: string) => map.rows.find((r) => r.name === name)?.ais
    assert.deepEqual(row('alpha'), { claude: ['user'], codex: ['shared'], gemini: ['user'] })
    assert.deepEqual(row('deep'), { claude: ['user'], codex: [], gemini: [] })
    assert.deepEqual(row('tool'), { claude: ['plugin:good'], codex: [], gemini: [] })
    assert.deepEqual(row('synced-tool'), { claude: ['plugin:team-skills'], codex: [], gemini: [] })
    assert.equal(row('stray'), undefined)
    assert.deepEqual(row('imagegen'), { claude: [], codex: ['system'], gemini: [] })
    assert.deepEqual(row('codexy'), { claude: [], codex: ['user'], gemini: [] })
    assert.deepEqual(row('gdocs'), { claude: [], codex: [], gemini: ['plugin:gdocs'] })
    assert.deepEqual(row('handoff'), { claude: [], codex: ['project:shop'], gemini: ['project:shop'] })
    assert.deepEqual(row('local'), { claude: ['project:shop'], codex: [], gemini: [] })
    assert.deepEqual(row('custom-one'), { claude: [], codex: [], gemini: ['custom'] })
    // Dot folders (trash) and disabled plugins are not read.
    assert.equal(row('trashed'), undefined)
    assert.equal(row('hidden'), undefined)
    const keys = map.sources.map((x) => `${x.ais.join('+')}|${x.dir}`)
    assert.equal(new Set(keys).size, keys.length)
    const codexUser = map.sources.find((x) => x.origin === 'user' && x.ais.includes('codex'))
    assert.equal(codexUser?.count, 1)
    const missing = await scanSkillMap(join(home, 'nobody'))
    assert.equal(missing.rows.length, 0)
    assert.ok(missing.sources.every((x) => !x.found && x.count === 0))
  } finally {
    await rm(home, { recursive: true, force: true })
  }
})

test('the worker answers matrix.get with ~ paths and ignores bad extra folders', async () => {
  const { home } = await fakeHome()
  process.env.SKILL_USAGE_HOME = home
  try {
    const worker = await mountWorker(main, { host: mockHost({ storage: {} }) })
    const m = await worker.request('matrix.get', { extra: { claude: ['not/absolute'], codex: [], gemini: [] } })
    assert.ok(m.rows.some((r) => r.name === 'alpha'))
    assert.ok(m.sources.every((x) => !x.dir.startsWith(home)))
    assert.ok(m.sources.some((x) => x.dir.startsWith('~')))
    assert.ok(!m.sources.some((x) => x.origin === 'custom'))
  } finally {
    delete process.env.SKILL_USAGE_HOME
    await rm(home, { recursive: true, force: true })
  }
})

test('the skill map tab shows a table with a column per AI, in Traditional Chinese by default', async () => {
  const snap: MatrixSnapshot = {
    scannedAt: 0,
    rows: buildMatrix([
      { source: { ais: ['claude'], dir: '~/.claude/skills', origin: 'user' }, names: ['alpha', 'beta'] },
      { source: { ais: ['codex'], dir: '~/.agents/skills', origin: 'shared' }, names: ['alpha'] }
    ]),
    sources: [{ ais: ['claude'], dir: '~/.claude/skills', origin: 'user', count: 2, found: true }]
  }
  const p = await mount(panel, {
    host: mockHost({ requests: { 'usage.get': { rows: [], tools: [], toolCalls: 0, sessions: { claude: 0, codex: 0 }, importing: { done: true, files: 0, total: 0 }, projects: [], current: null, project: null, session: null, scannedAt: null, range: 30 }, 'matrix.get': snap } }),
    persisted: { plugin: { showTiles: false, tab: 'matrix' } }
  })
  assert.ok(p.find({ text: '共 2 個技能｜Claude 2｜Codex 1｜Gemini 0' }))
  assert.ok(p.find({ type: 'Table' }))
  assert.ok(p.find({ type: 'Button', text: '重新讀取' }))
  await p.select({ label: '顯示' }, 'partial')
  assert.deepEqual(p.errors, [])
})
