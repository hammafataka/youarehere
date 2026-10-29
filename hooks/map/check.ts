import { readPlaces } from './code'
import type { Arrow, Box, Ref, Status, WayMap } from '../../types'

/** How far from the given line a symbol may stand and still count as there. */
const NEAR = 3

/** What Claude sends, before any of it is believed. */
export type RawRef = { path?: unknown; line?: unknown; symbol?: unknown }
export type RawMap = { title?: unknown; boxes?: unknown; arrows?: unknown; steps?: unknown }

type Drafted = { map: WayMap } | { errors: string[] }

const MAX_BOXES = 60

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)

const text = (v: unknown): string =>
  typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f-\u009f]+/g, ' ').trim() : ''

const refOf = (raw: unknown): Ref | undefined => {
  if (!isRecord(raw)) return undefined
  const path = text(raw.path)
  if (path === '') return undefined
  const symbol = text(raw.symbol)
  const line = typeof raw.line === 'number' && raw.line >= 1 ? Math.floor(raw.line) : undefined

  return { path, ...(line === undefined ? {} : { line }), ...(symbol === '' ? {} : { symbol }) }
}

/**
 * Reads the shape of a map Claude sent. Everything starts as a guess: only
 * the code check may promote it.
 */
export const parseMap = (raw: RawMap, id: string): Drafted => {
  const errors: string[] = []
  const title = text(raw.title)
  if (title === '') errors.push('title is missing')
  const boxes: Box[] = []
  const ids = new Set<string>()

  for (const one of Array.isArray(raw.boxes) ? raw.boxes : []) {
    if (!isRecord(one)) continue
    const boxId = text(one.id)
    const label = text(one.label)
    if (boxId === '' || label === '') {
      errors.push('every box needs an id and a label')
      continue
    }
    if (ids.has(boxId)) {
      errors.push(`two boxes have the id "${boxId}"`)
      continue
    }
    ids.add(boxId)
    const ref = refOf(one.ref)
    const files = (Array.isArray(one.files) ? one.files : []).map(text).filter(f => f !== '')
    if (ref && files.length === 0) files.push(ref.path)
    boxes.push({ id: boxId, label, files, ...(ref ? { ref } : {}), status: 'guess' })
  }
  if (boxes.length === 0) errors.push('boxes is empty')
  if (boxes.length > MAX_BOXES) errors.push(`${boxes.length} boxes is too many, ${MAX_BOXES} at most`)

  const joined = (list: unknown, what: string): Arrow[] => {
    const found: Arrow[] = []
    for (const one of Array.isArray(list) ? list : []) {
      if (!isRecord(one)) continue
      const from = text(one.from)
      const to = text(one.to)
      const missing = [from, to].filter(end => !ids.has(end))
      if (missing.length > 0) {
        errors.push(`${what} ${from || '?'} -> ${to || '?'} names no box: ${missing.join(', ') || '?'}`)
        continue
      }
      const label = text(one.label)
      const ref = refOf(one.ref)
      found.push({ from, to, ...(label === '' ? {} : { label }), ...(ref ? { ref } : {}), status: 'guess' })
    }

    return found
  }
  const arrows = joined(raw.arrows, 'arrow')
  const steps = joined(raw.steps, 'step').map(step => ({ ...step, label: step.label ?? '' }))
  if (errors.length > 0) return { errors }

  return { map: { version: 1, id, title, boxes, arrows, ...(steps.length > 0 ? { steps } : {}) } }
}

const escaped = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** The names in what Claude wrote: `Auth.login()` is `Auth`, then `login`. */
const partsOf = (symbol: string): string[] => {
  const parts = symbol.replace(/\(.*$/s, '').split(/::|->|[.#]/).filter(p => p !== '')

  return parts.length > 0 ? parts : [symbol]
}

/** Lines, from 1, that hold the symbol as a whole word. */
const linesWith = (lines: readonly string[], symbol: string): number[] => {
  const word = new RegExp(`(?<![\\p{L}\\p{N}_$])${escaped(symbol)}(?![\\p{L}\\p{N}_$])`, 'u')

  return lines.flatMap((line, i) => (word.test(line) ? [i + 1] : []))
}

const DEFINES =
  /\b(function|class|interface|type|enum|struct|trait|impl|def|fn|func|fun|const|let|var|val|module|object|record|macro|create\s+table)\b/i

/** Whole strings a symbol can stand for: itself, the text it quotes, or the path in `POST /users`. */
const textsOf = (symbol: string): string[] => {
  const quoted = /(["'`])(.+?)\1/.exec(symbol)?.[2]
  const route = /^[A-Za-z]+\s+(\/\S*)$/.exec(quoted ?? symbol)?.[1]

  return [symbol, ...(quoted === undefined ? [] : [quoted]), ...(route === undefined ? [] : [route])]
}

const bare = (name: string) => name.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')
const SELF = ['this', 'self', 'super', 'module', 'exports', 'default']

/** Every line a symbol stands on. The lower the rank, the likelier it is the place that was meant. */
export const placesOf = (symbol: string, path: string, source: string): { line: number; rank: number }[] => {
  const parts = partsOf(symbol)
  const name = parts.at(-1)!
  const read = readPlaces(path, source, name, textsOf(symbol))
  if (read === undefined) {
    const lines = source.split('\n')
    const whole = linesWith(lines, symbol)

    return (whole.length > 0 ? whole : linesWith(lines, name)).map(line => ({ line, rank: DEFINES.test(lines[line - 1] ?? '') ? 0 : 1 }))
  }
  const given = parts.at(-2)
  const owner = given === undefined || SELF.includes(given) ? undefined : bare(given)
  const isFile = owner !== undefined && bare(path.slice(path.lastIndexOf('/') + 1).replace(/\.\w+$/, '')) === owner

  return read.flatMap(({ line, kind, owners, classes, before }) => {
    const rank = ['defined', 'used', 'aside'].indexOf(kind)
    if (owner === undefined || owners.some(one => bare(one) === owner) || (before !== undefined && bare(before) === owner)) return [{ line, rank }]
    // The same name in another class is another thing, and so is `this.name` there, unless it is inherited.
    const isOwn = before !== undefined && ['this', 'self'].includes(bare(before)) && readPlaces(path, source, given!, [])?.length === 0
    if ((kind === 'defined' || isOwn) && classes.length > 0 && !isFile) return []

    return [{ line, rank: rank + 3 }]
  })
}

/**
 * Checks one reference against its file's text; `undefined` means no file.
 *
 * It proves the place exists, not that Claude's description of it is right.
 * A line nobody can prove (no symbol was named) is dropped, not trusted.
 */
export const checkRef = (ref: Ref, source: string | undefined): { ref: Ref; status: Status } => {
  if (source === undefined) return { ref, status: 'guess' }
  if (ref.symbol === undefined) return { ref: { path: ref.path }, status: 'checked' }
  const places = placesOf(ref.symbol, ref.path, source)
  if (places.length === 0) return { ref, status: 'guess' }
  const given = ref.line
  const near = given === undefined ? [] : places.filter(({ line }) => Math.abs(line - given) <= NEAR)
  const best = Math.min(...places.map(place => place.rank))
  // Near the line Claude gave, the nearest wins; else the symbol moved, and
  // its definition is the best place to send someone.
  const [place] = (near.length > 0 ? near : places.filter(({ rank }) => rank === best)).sort((a, b) =>
    given === undefined ? a.line - b.line : Math.abs(a.line - given) - Math.abs(b.line - given) || a.rank - b.rank,
  )

  return { ref: { ...ref, line: place!.line }, status: 'checked' }
}

/** Every path the check has to read. */
export const refPaths = (map: WayMap): string[] => [
  ...new Set(
    [...map.boxes, ...map.arrows, ...(map.steps ?? [])].flatMap(one => (one.ref ? [one.ref.path] : [])),
  ),
]

/**
 * Whether an arrow's place speaks against it: the file or the name there belongs to a box it
 * does not touch, and nothing on that line names one of its ends. A place in no box can be the
 * wiring between two, so that is no objection.
 */
const isAgainst = (map: WayMap, { from, to, ref }: Arrow, sources: ReadonlyMap<string, string>): boolean => {
  if (!ref) return false
  const ends = map.boxes.filter(box => box.id === from || box.id === to)
  const others = map.boxes.filter(box => box.id !== from && box.id !== to)
  const nameOf = (one?: Ref) => (one?.symbol === undefined ? undefined : partsOf(one.symbol).at(-1))
  const text = ref.line === undefined ? '' : (sources.get(ref.path)?.split('\n')[ref.line - 1] ?? '')
  const isNamed = ends.some(box => {
    const end = nameOf(box.ref)

    return end !== undefined && (end === nameOf(ref) || linesWith([text], end).length > 0)
  })
  if (isNamed) return false
  const holds = (box: Box) => box.files.includes(ref.path) || box.ref?.path === ref.path
  const isElsewhere = !ends.some(holds) && ends.every(box => box.files.length > 0) && others.some(holds)

  return isElsewhere || (ref.symbol !== undefined && others.some(box => nameOf(box.ref) === nameOf(ref)))
}

/** Marks each box, arrow and step `checked` or `guess` from the files' text. */
export const checkMap = (map: WayMap, sources: ReadonlyMap<string, string>): WayMap => {
  const judged = <T extends { ref?: Ref; status: Status }>(one: T): T =>
    one.ref ? { ...one, ...checkRef(one.ref, sources.get(one.ref.path)) } : { ...one, status: 'guess' }

  const line = <T extends Arrow>(one: T): T => {
    const now = judged(one)

    return isAgainst(map, now, sources) ? { ...now, status: 'guess' } : now
  }

  return {
    ...map,
    boxes: map.boxes.map(judged),
    arrows: map.arrows.map(line),
    ...(map.steps ? { steps: map.steps.map(line) } : {}),
  }
}

const count = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : n > 1 && one.endsWith('x') ? 'es' : 's'}`

/** The one short line Claude gets back. The picture is never sent. */
export const summary = (map: WayMap, isExpected: (box: Box) => boolean = () => false): string => {
  const guesses = map.boxes.filter(box => box.status === 'guess' && !isExpected(box))
  const lines = map.steps ?? map.arrows
  const loose = lines.filter(one => one.status === 'guess').length
  const what = map.steps ? 'step' : 'arrow'

  return [
    `Drawn: ${count(map.boxes.length, 'box')}, ${count(lines.length, what)}`,
    ...(guesses.length > 0
      ? [`${guesses.length} ${guesses.length === 1 ? 'guess' : 'guesses'} (${guesses.map(b => b.label).join(', ')})`]
      : []),
    ...(loose > 0 ? [`${count(loose, what)} without a checked ref`] : []),
  ].join(', ')
}

/** A redraw lists the boxes it shares with the last one in their old order. */
export const inOldOrder = (map: WayMap, old: WayMap | undefined): WayMap => {
  if (!old) return map
  const place = new Map(old.boxes.map((box, i) => [box.id, i]))
  const kept = map.boxes.filter(b => place.has(b.id)).sort((a, b) => place.get(a.id)! - place.get(b.id)!)

  return { ...map, boxes: [...kept, ...map.boxes.filter(b => !place.has(b.id))] }
}
