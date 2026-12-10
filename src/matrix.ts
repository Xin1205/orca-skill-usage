// Which AI can read which skill: pure logic and types, shared by the worker (scan) and the panel (table). No node imports.

export type Ai = 'claude' | 'codex' | 'gemini'
export const AIS: readonly Ai[] = ['claude', 'codex', 'gemini']

/** Extra skill folders per AI, typed in by the person. Empty by default. */
export type MatrixExtra = Record<Ai, string[]>

/** One folder the scan reads: the AIs that read it and an origin code (user, system, shared, plugin:x, project:x, custom). */
export type MatrixSource = { ais: Ai[]; dir: string; origin: string }

/** A folder after the scan: how many skills it holds; `found` = the folder exists. */
export type MatrixSourceOut = MatrixSource & { count: number; found: boolean }

/** One skill name and, per AI, the origins it comes from (empty = that AI cannot read it). */
export type MatrixRow = { name: string; ais: Record<Ai, string[]> }

export type MatrixSnapshot = { rows: MatrixRow[]; sources: MatrixSourceOut[]; scannedAt: number }

export const MAX_EXTRA = 10
const MAX_PATH = 300
const MAX_ROWS = 2000

export const emptyExtra = (): MatrixExtra => ({ claude: [], codex: [], gemini: [] })

/** Absolute path on Windows (`C:\`, `\\server`) or POSIX (`/`). */
const absolute = (p: string): boolean => /^[A-Za-z]:[\\/]/.test(p) || p.startsWith('\\\\') || p.startsWith('/')

/** The panel is untrusted input: only absolute paths, short, a few per AI, no duplicates. */
export function normalizeExtra(raw: unknown): MatrixExtra {
  const out = emptyExtra()
  const v = typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>) : {}
  for (const ai of AIS) {
    const list = Array.isArray(v[ai]) ? (v[ai] as unknown[]) : []
    for (const p of list) {
      if (typeof p !== 'string') continue
      const path = p.trim()
      if (path === '' || path.length > MAX_PATH || path.includes('\0') || !absolute(path) || out[ai].includes(path)) continue
      out[ai].push(path)
      if (out[ai].length >= MAX_EXTRA) break
    }
  }
  return out
}

/** Text of a textarea (one path per line) -> list of paths. */
export const linesToPaths = (text: string): string[] => text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean)

/** Joins the scanned folders into one row per skill name; each AI lists where it reads the skill from. */
export function buildMatrix(found: { source: MatrixSource; names: string[] }[]): MatrixRow[] {
  const byName = new Map<string, MatrixRow>()
  for (const { source, names } of found) {
    for (const name of names) {
      let row = byName.get(name)
      if (row === undefined) {
        if (byName.size >= MAX_ROWS) continue
        row = { name, ais: { claude: [], codex: [], gemini: [] } }
        byName.set(name, row)
      }
      for (const ai of source.ais) if (!row.ais[ai].includes(source.origin)) row.ais[ai].push(source.origin)
    }
  }
  return [...byName.values()].sort((a, b) => a.name.localeCompare(b.name))
}

/** How many AIs can read the skill. */
export const reach = (r: MatrixRow): number => AIS.filter((ai) => r.ais[ai].length > 0).length

/** Panel filter: all, `partial` (not every AI has it), `shared` (every AI has it) or one AI only (`only:claude`). */
export function filterMatrix(rows: MatrixRow[], show: string, query: string): MatrixRow[] {
  const q = query.trim().toLowerCase()
  return rows.filter((r) => {
    if (q !== '' && !r.name.toLowerCase().includes(q)) return false
    if (show === 'partial') return reach(r) < AIS.length
    if (show === 'shared') return reach(r) === AIS.length
    if (show.startsWith('only:')) {
      const ai = show.slice(5) as Ai
      return AIS.includes(ai) && reach(r) === 1 && r.ais[ai].length > 0
    }
    return true
  })
}

/** Skills per AI. */
export function countByAi(rows: MatrixRow[]): Record<Ai, number> {
  const out: Record<Ai, number> = { claude: 0, codex: 0, gemini: 0 }
  for (const r of rows) for (const ai of AIS) if (r.ais[ai].length > 0) out[ai]++
  return out
}
