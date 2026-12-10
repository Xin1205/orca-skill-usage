// `orca plugin check` and `shot --scenario` render the panel once per scenario, each with the worker on a fresh host.
// The demo scenarios show made-up numbers (src/demo.ts), so no real skill or project name ever ends up in a picture.
import { defineCheck } from 'orca/testing'
import { demoSnapshot } from './demo'
import { buildMatrix } from './matrix'

const demo = { demo: true }
// A large setup (plugins bring hundreds of skills): 1000 copies of the fullest demo card.
const base = demoSnapshot({ range: 30, scope: 'all' })
const many = { ...base, rows: Array.from({ length: 1000 }, (_, i) => ({ ...base.rows[0], id: `skill-${i}`, label: `skill-${i}`, last: Date.now() })) }
// Made-up skill map for the skill map tab: no real skill name or path ends up in a picture.
const matrix = {
  scannedAt: 0,
  rows: buildMatrix([
    { source: { ais: ['claude'], dir: '~/.claude/skills', origin: 'user' }, names: ['seo-audit', 'release-notes', 'pdf-tools'] },
    { source: { ais: ['codex'], dir: '~/.agents/skills', origin: 'shared' }, names: ['seo-audit', 'release-notes'] },
    { source: { ais: ['gemini'], dir: '~/.gemini/config/skills', origin: 'user' }, names: ['seo-audit'] }
  ]),
  sources: [
    { ais: ['claude'] as const, dir: '~/.claude/skills', origin: 'user', count: 3, found: true },
    { ais: ['codex'] as const, dir: '~/.agents/skills', origin: 'shared', count: 2, found: true },
    { ais: ['gemini'] as const, dir: '~/.gemini/config/skills', origin: 'user', count: 1, found: true }
  ].map((x) => ({ ...x, ais: [...x.ais] }))
}
const plugin = (values: Record<string, unknown>) => ({ storage: demo, persisted: { plugin: values } })

export default defineCheck({
  fresh: {},
  // The overview with the summary tiles.
  demo: { storage: demo },
  // Cards of the Skills tab: where an entry exists and where it is used.
  cards: plugin({ showTiles: false, tab: 'skill' }),
  // Only what was not called in the period.
  unused: plugin({ showTiles: false, tab: 'skill', onlyUnused: true, sortBy: 'tokens' }),
  // The same cards with the details of one skill open: path, always-loaded and per-call tokens.
  details: plugin({ showTiles: false, tab: 'skill', openCards: { 'skill:seo-audit': true } }),
  // Entries that are not installed any more or that Claude Code brings itself.
  gone: plugin({ showTiles: false, tab: 'skill', onlyGone: true, openCards: { 'skill:legacy-exporter': true } }),
  mcp: plugin({ showTiles: false, tab: 'mcp' }),
  // One project chosen: its own entries and the calls that happened there.
  project: plugin({ project: '-demo-shop-site', range: 7 }),
  // The most used tools and the settings.
  other: plugin({ showTiles: false, tab: 'other' }),
  // The same in German.
  de: plugin({ lang: 'de', showTiles: false, tab: 'skill' }),
  'de-overview': plugin({ lang: 'de' }),
  // Orca refuses a render past 5000 nodes: the list draws a capped number of cards.
  // Which AI can read which skill.
  matrix: { storage: demo, persisted: { plugin: { showTiles: false, tab: 'matrix' } }, requests: { 'matrix.get': () => matrix } },
  large: { persisted: { plugin: { showTiles: false, tab: 'skill' } }, requests: { 'usage.get': () => many } }
})
