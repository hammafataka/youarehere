import type { Func } from '../map/code'

/** What a test run says about one file. `undefined` always means that nobody counted it. */
export type Cover = {
  /** How often a function was called. */
  calls: (one: Func) => number | undefined
  /** How often the code at an offset ran. */
  at: (offset: number) => number | undefined
}

type Spot = { from: number; to: number; count: number }

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const list = (v: unknown) => (Array.isArray(v) ? v : [])

const startsOf = (source: string): number[] => {
  const starts = [0]
  for (let i = source.indexOf('\n'); i >= 0; i = source.indexOf('\n', i + 1)) starts.push(i + 1)

  return starts
}

/** The count of the smallest spot around an offset. */
const innermost = (spots: readonly Spot[], offset: number): number | undefined => {
  let best: Spot | undefined
  for (const spot of spots) if (spot.from <= offset && offset < spot.to && (!best || spot.to - spot.from <= best.to - best.from)) best = spot

  return best?.count
}

/** Jest, Vitest, c8 and nyc: `coverage-final.json`. Columns count from 0. */
export const fromIstanbul = (raw: unknown, source: string): Cover | undefined => {
  if (!isRecord(raw) || !isRecord(raw.fnMap) || !isRecord(raw.f) || !isRecord(raw.statementMap) || !isRecord(raw.s)) return undefined
  const starts = startsOf(source)
  // Without a column it is the end of the line.
  const offset = (pos: unknown) =>
    isRecord(pos) && typeof pos.line === 'number' ? (typeof pos.column === 'number' ? (starts[pos.line - 1] ?? source.length) + pos.column : (starts[pos.line] ?? source.length)) : undefined
  const count = (counts: Record<string, unknown>, key: string) => (typeof counts[key] === 'number' ? counts[key] : 0)
  const { f, s } = raw
  const heads = Object.entries(raw.fnMap).flatMap(([key, one]) => {
    const [from, body] = isRecord(one) ? [one.decl, one.loc].map(place => (isRecord(place) ? offset(place.start) : undefined)) : []

    return from === undefined && body === undefined ? [] : [{ from: from ?? body!, body, count: count(f, key) }]
  }).sort((a, b) => a.from - b.from)
  const spots = Object.entries(raw.statementMap).flatMap(([key, one]) => {
    const [from, to] = isRecord(one) ? [offset(one.start), offset(one.end)] : []

    return from === undefined || to === undefined ? [] : [{ from, to: Math.max(to, from + 1), count: count(s, key) }]
  })

  return { calls: ({ from, body }) => heads.find(head => head.body === body || (head.from >= from && head.from <= body))?.count, at: at => innermost(spots, at) }
}

/** What Node puts below a TypeScript file whose types it blanked out. Nothing above it moves. */
const NAMED = '\n\n//# sourceURL='

/** Node's own: the `functions` of one script. Offsets are those of the file, unless it was compiled on the way. */
export const fromV8 = (raw: unknown, source: string, url = ''): Cover | undefined => {
  const spots = list(raw).flatMap(one =>
    (isRecord(one) ? list(one.ranges) : []).flatMap((range): Spot[] =>
      isRecord(range) && typeof range.startOffset === 'number' && typeof range.endOffset === 'number' && typeof range.count === 'number'
        ? [{ from: range.startOffset, to: range.endOffset, count: range.count }]
        : [],
    ),
  )
  if (spots.length === 0) return undefined
  const whole = Math.max(...spots.map(spot => spot.to - spot.from))
  // The whole file runs when it is loaded. That is no path through it.
  const inner = spots.filter(spot => spot.to - spot.from < whole)
  // Another length is code that was compiled on the way, and its offsets are not those of the file.
  if (whole !== source.length + NAMED.length + url.length && (whole < source.trimEnd().length || whole > source.length)) return undefined

  return { calls: ({ body }) => innermost(inner, body), at: at => innermost(inner, at) }
}

/**
 * `go test -coverprofile`: one block a line, `name:line.col,line.col statements count`.
 * `name` is the file as Go names it, below its module. With several packages
 * each block stands there once for every package that was tested.
 */
export const fromGo = (profile: string, name: string, source: string): Cover | undefined => {
  const starts = startsOf(source)
  const at = (line: string, col: string) => (starts[Number(line) - 1] ?? source.length) + Number(col) - 1
  const blocks = new Map<string, Spot>()
  for (const row of profile.split('\n')) {
    if (!row.startsWith(`${name}:`)) continue
    const [, l1, c1, l2, c2, count] = /^(\d+)\.(\d+),(\d+)\.(\d+) \d+ (\d+)$/.exec(row.slice(name.length + 1).trim()) ?? []
    if (count === undefined) continue
    const spot = { from: at(l1!, c1!), to: at(l2!, c2!), count: Number(count) }
    const key = `${spot.from},${spot.to}`
    blocks.set(key, { ...spot, count: spot.count + (blocks.get(key)?.count ?? 0) })
  }
  const spots = [...blocks.values()].sort((a, b) => a.from - b.from)
  if (spots.length === 0) return undefined

  return { calls: ({ body, to }) => spots.find(spot => spot.from >= body && spot.from < to)?.count, at: offset => innermost(spots, offset) }
}

/** `pytest --cov-report=json`: which lines ran, and not how often, so a count is 0 or 1. */
export const fromPython = (raw: unknown, source: string): Cover | undefined => {
  if (!isRecord(raw)) return undefined
  const lines = new Map([...list(raw.missing_lines).map(line => [line, 0] as const), ...list(raw.executed_lines).map(line => [line, 1] as const)])
  if (lines.size === 0) return undefined
  const lineOf = (offset: number) => source.slice(0, offset).split('\n').length

  return {
    calls: ({ from, to }) => {
      // The line of the `def` runs when the file is loaded.
      for (let line = lineOf(from) + 1; line <= lineOf(Math.max(from, to - 1)); line++) if (lines.has(line)) return lines.get(line)

      return undefined
    },
    at: offset => lines.get(lineOf(offset)),
  }
}

/** The same file in several processes. */
export const together = (covers: readonly Cover[]): Cover => {
  const sum = (counts: readonly (number | undefined)[]) => counts.reduce((all, one) => (one === undefined ? all : (all ?? 0) + one), undefined)

  return { calls: one => sum(covers.map(cover => cover.calls(one))), at: offset => sum(covers.map(cover => cover.at(offset))) }
}
