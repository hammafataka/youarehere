import type { EngineInterface } from 'claude-code'

import type { Box, SavedMap, Stale, WayMap } from '../../types'
import { checkMap, placesOf } from './check'

const KEY = 'maps'
/** Maps kept for one folder. The parts drawn inside a map come and go with it. */
const EACH = 12
/** The store holds 4 MiB in all, and the fence keeps its plan there too. */
const MOST = 1_000_000
const MOST_OF_ONE = 250_000

/** A short print of a text. It only has to tell a changed text from the old one. */
export const printOf = (text: string): string => {
  let [a, b] = [0xdeadbeef, 0x41c6ce57]
  for (const char of text.replace(/\r\n/g, '\n')) {
    const code = char.codePointAt(0)!
    a = Math.imul(a ^ code, 2654435761)
    b = Math.imul(b ^ code, 1597334677)
  }

  return (a >>> 0).toString(36) + (b >>> 0).toString(36)
}

const depthOf = (line: string) => /^\s*/.exec(line)![0].replace(/\t/g, '    ').length

/** The lines that belong to what is defined at `line`: everything deeper, and the line that closes it. */
export const blockAt = (source: string, line: number): string => {
  const lines = source.split('\n')
  const depth = depthOf(lines[line - 1] ?? '')
  let end = line
  for (let i = line; i < lines.length; i++) {
    const text = lines[i]!
    if (text.trim() === '') continue
    if (depthOf(text) > depth) end = i + 1
    // `}` ends it; `) {` ends only the opening line.
    else if (depthOf(text) === depth && /^\s*[)\]}]/.test(text)) {
      end = i + 1
      if (!/[{(:[]\s*$|=>\s*$/.test(text)) break
    } else break
  }

  return lines.slice(line - 1, end).join('\n')
}

const COMMENT = /^\s*(\*|\/\*|\/\/|#\s|--\s|<!--)/
const FLOW = /^\s*[})\]]*\s*(if|else|elif|for|while|do|try|catch|except|finally|switch|case|match|with|unless)\b/
/** The line that opens a function, or a call that is handed one. */
const RUNS = /\(|=>/
const HOLDS = /\b(class|interface|enum|struct|type|object|trait|impl|namespace|module)\b/

/** The code a line is about: its own block, or the function around it where it is only a line in one. */
export const codeAt = (source: string, line: number): string => {
  const lines = source.split('\n')
  const isAside = (at: number) => COMMENT.test(lines[at - 1]!) || lines[at - 1]!.trim() === ''
  let at = line
  while (at < lines.length && isAside(at)) at++
  if (isAside(at)) at = line
  const own = blockAt(source, at)
  while (at > 0) {
    const text = lines[at - 1]!
    const block = blockAt(source, at)
    if (block.includes('\n') && !FLOW.test(text)) return at === line || block === own || (RUNS.test(text) && !HOLDS.test(text)) ? block : own
    const depth = depthOf(text)
    for (at--; at > 0 && (lines[at - 1]!.trim() === '' || depthOf(lines[at - 1]!) >= depth); ) at--
  }

  return own
}

/** A word can stand in very many places. The nearest ones are enough. */
const MOST_PLACES = 200

/** What a box stands on: the code of its symbol, or its files where it names none. */
const standsOn = (box: Box, sources: ReadonlyMap<string, string>): string | undefined => {
  const { ref } = box
  const at = ref && sources.get(ref.path)
  if (ref?.line !== undefined && at !== undefined) return printOf(codeAt(at, ref.line))
  const texts = box.files.map(path => sources.get(path))

  return texts.length === 0 || texts.every(text => text === undefined) ? undefined : texts.map(text => (text === undefined ? '-' : printOf(text))).join(' ')
}

/** Every file the check of a saved map has to read. */
export const savedPaths = (map: WayMap): string[] => [
  ...new Set([...map.boxes, ...map.arrows].flatMap(one => [...(one.ref ? [one.ref.path] : []), ...('files' in one ? one.files : [])])),
]

/** Checks a map again. A line that moved follows its code; `prints` says how the code looked when the map was drawn. */
export const staleBoxes = (
  map: WayMap, sources: ReadonlyMap<string, string>, prints: SavedMap['prints'],
): { map: WayMap; stale: Record<string, Stale>; prints: SavedMap['prints'] } => {
  const now = checkMap(map, sources)
  // The same word can stand in many places. The one with the same code around it is the one that was meant.
  now.boxes = now.boxes.map((box, i) => {
    const { symbol, path, line: given } = map.boxes[i]!.ref ?? {}
    const source = path === undefined ? undefined : sources.get(path)
    const was = prints[box.id]
    if (!box.ref || symbol === undefined || given === undefined || source === undefined || was === undefined || standsOn(box, sources) === was) return box
    const line = placesOf(symbol, box.ref.path, source)
      .map(place => place.line)
      .sort((a, b) => Math.abs(a - given) - Math.abs(b - given))
      .slice(0, MOST_PLACES)
      .find(at => printOf(codeAt(source, at)) === was)

    return line === undefined ? box : { ...box, ref: { ...box.ref, line } }
  })
  // The line of an arrow is in the code of the box it starts from, and moves with it.
  const shiftOf = (id: string, path: string | undefined) => {
    const i = map.boxes.findIndex(box => box.id === id)
    const [was, is] = [map.boxes[i]?.ref, now.boxes[i]?.ref]

    return was?.line !== undefined && is?.line !== undefined && was.path === path ? is.line - was.line : 0
  }
  const arrows = map.arrows.map(arrow =>
    arrow.ref?.line === undefined ? arrow : { ...arrow, ref: { ...arrow.ref, line: Math.max(1, arrow.ref.line + shiftOf(arrow.from, arrow.ref.path)) } },
  )
  if (JSON.stringify(arrows) !== JSON.stringify(map.arrows)) now.arrows = checkMap({ ...map, arrows }, sources).arrows
  const stale: Record<string, Stale> = {}
  const next: SavedMap['prints'] = {}
  now.boxes.forEach((box, i) => {
    const was = prints[box.id]
    const is = standsOn(box, sources)
    if (is !== undefined) next[box.id] = is
    if (map.boxes[i]!.status === 'checked' && box.status === 'guess') stale[box.id] = 'gone'
    else if (was !== undefined && is === undefined) stale[box.id] = 'gone'
    else if (was !== undefined && is !== was) stale[box.id] = 'outdated'
  })

  return { map: now, stale, prints: next }
}

/** The list with one more map in it, the newest first, and no longer than it may be. */
export const keepMaps = (list: readonly SavedMap[], one: SavedMap): SavedMap[] => {
  if (JSON.stringify(one).length > MOST_OF_ONE) return [...list]
  const isSame = (old: SavedMap) => old.id === one.id || (one.parent !== undefined && old.parent?.map === one.parent.map && old.parent.box === one.parent.box)
  // What was inside a part that is drawn anew goes with it, as its boxes may be others now.
  let kept = [one, ...list.filter(old => !isSame(old))]
  const drop = (id: string) => {
    const gone = new Set([id])
    for (let before = 0; before !== gone.size; ) {
      before = gone.size
      for (const old of kept) if (old.parent && gone.has(old.parent.map)) gone.add(old.id)
    }
    kept = kept.filter(old => !gone.has(old.id))
  }
  // A part whose whole map is gone has no way back up.
  for (const old of kept) if (old.parent && !kept.some(other => other.id === old.parent!.map)) drop(old.id)
  const tops = () => kept.filter(old => old.parent === undefined)
  // Working inside a map keeps it as fresh as its newest part.
  const freshest = (top: SavedMap): number => kept.findIndex(old => {
    let up: SavedMap | undefined = old
    while (up?.parent) up = kept.find(other => other.id === up!.parent!.map)

    return up?.id === top.id
  })
  const oldest = (some: SavedMap[]) => [...some].sort((a, b) => freshest(b) - freshest(a))[0]!
  for (let here = tops().filter(old => old.root === one.root); here.length > EACH; here = tops().filter(old => old.root === one.root)) drop(oldest(here).id)
  while (JSON.stringify(kept).length > MOST && tops().length > 1) drop(oldest(tops()).id)

  return kept
}

export async function savedMaps($: EngineInterface, root: string): Promise<SavedMap[]> {
  const list = (await $.store.get(KEY)) as SavedMap[] | undefined

  return (Array.isArray(list) ? list : []).filter(one => one.root === root)
}

/** A map that cannot be kept is still drawn, so this only tells. */
export async function saveMap($: EngineInterface, one: SavedMap): Promise<boolean> {
  try {
    for (let tries = 0; tries < 5; tries++) {
      const held = await $.store.get(KEY, { isVersioned: true })
      const { isSet } = await $.store.set(KEY, keepMaps(Array.isArray(held.value) ? (held.value as SavedMap[]) : [], one), { ifVersion: held.version })
      if (isSet) return true
    }
    $.ui.log('the map could not be saved: others kept writing', { to: 'debug' })
  } catch (error) {
    $.ui.log(`the map could not be saved: ${String(error)}`, { to: 'debug' })
  }

  return false
}

const DAY = 86_400_000

export const ageOf = (from: number, now: number): string => {
  const days = Math.floor((now - from) / DAY)

  return days < 1 ? 'today' : days === 1 ? 'yesterday' : `${days} days ago`
}

/** The map of the inside of a box, if one was drawn. */
export const partOf = (list: readonly SavedMap[], map: string, box: string): SavedMap | undefined =>
  list.find(one => one.parent?.map === map && one.parent.box === box)

/** How a place to be inside of is written for Claude, and read back. It counts only where that box really is. */
export const placeIn = (map: string, box: string) => `${map}:${box}`
export const readPlace = (inside: unknown, maps: readonly WayMap[]): SavedMap['parent'] =>
  maps.flatMap(map => map.boxes.map(box => ({ map: map.id, box: box.id }))).find(place => placeIn(place.map, place.box) === inside)

/** A list says what it is about. Its own title is only for Claude. */
export const nameOf = ({ map }: Pick<SavedMap, 'map'>): string =>
  !map.recap ? map.title : map.recap.past ? `What changed since ${map.recap.past.since}` : 'How this project works'
const sizeOf = ({ map, board }: SavedMap): string =>
  map.recap ? `${map.boxes.length} ${map.boxes.length === 1 ? 'entry' : 'entries'}` : `${map.boxes.length} ${map.boxes.length === 1 ? 'box' : 'boxes'}${board?.isHalf ? ', unfinished' : ''}`

/** Maps that are not a part of another one, the newest first: `/map open 1` is the first line. */
export const topMaps = (list: readonly SavedMap[]): SavedMap[] => list.filter(one => one.parent === undefined)

export const listText = (list: readonly SavedMap[], now: number): string =>
  list.length === 0
    ? 'No saved maps here yet. Try /map how does login work, or /map tour'
    : [...list.map((one, i) => `${i + 1}. ${nameOf(one)} (${sizeOf(one)}, ${ageOf(one.at, now)})`), 'Open one with /map open <number>'].join('\n')

export const staleWords = (stale: Record<string, Stale> | undefined): string => {
  const count = Object.keys(stale ?? {}).length

  return count === 0 ? '' : `${count} ${count === 1 ? 'box' : 'boxes'} out of date`
}

/** The map as Claude would send it, without what You Are Here adds. */
export const asDrawn = ({ title, boxes, arrows, steps }: WayMap): string => {
  const bare = <T extends { status: unknown }>(list: readonly T[]) => list.map(({ status: _, ...one }) => one)

  return JSON.stringify({ title, boxes: bare(boxes), arrows: bare(arrows), ...(steps ? { steps: bare(steps) } : {}) })
}
