import type { Arrow, Box, WayMap } from '../../types'
import { graphlib, layout as dagre } from '../vendor/dagre.js'
import { cells, cut } from './width'

/** The terminal draws the focus bar in the column left of a card. */
export const BAR = 1
const SIDE_BY_SIDE = 3
const MIN_WIDTH = 13
/** On a board, where `● step 12` and `ready` stand in the border side by side. */
const MIN_IN_ORDER = 23
/** The longest and the shortest that a row of text in a box is cut to. */
const MOST = 28
const LEAST = 9
/** How far beside the middle of a box the arrows that climb to it end: the first that keeps all arrows apart. */
const CLIMBS = [3, -3, 5, -5, 2, -2]
/** Rounds of pulling each box towards those it is joined to. */
const ROUNDS = 24

export type Placed = {
  box: Box
  /** Column of the box's left border. */
  x: number
  y: number
  width: number
  /** The text inside the border, one string per row. */
  rows: string[]
}

export type Layout = {
  width: number
  height: number
  /** In reading order, which is also the order of Tab and the arrow keys. */
  boxes: Placed[]
  /** One string per row, the arrows alone. */
  lines: string[]
  /** Which arrows, by their place in the map, are drawn in a cell: row * width + column. */
  owners: ReadonlyMap<number, readonly number[]>
  /** Places where two arrows had to share a line, so one cannot tell them apart. */
  tangles: number
}

/** Drops the extension before it cuts into the name itself. */
const fileName = (path: string, max: number): string => {
  const name = path.slice(path.lastIndexOf('/') + 1)

  return cells(name) <= max ? name : cut(name.replace(/(?<=.)\.[^.]*$/, ''), max)
}

/** The last row of a box: where it is. */
export const whereOf = (box: Box, max: number): string => {
  if (box.ref && box.status === 'checked') {
    const line = box.ref.line === undefined ? '' : `:${box.ref.line}`

    return fileName(box.ref.path, max - line.length) + line
  }
  const file = box.files[0]

  return file === undefined ? '' : fileName(file, max)
}

/** A label on one row, or on two when it is too long for one. */
const labelRows = (label: string, max: number): string[] => {
  if (cells(label) <= max) return [label]
  const words = label.split(' ')
  let first = words.shift()!
  while (words.length > 0 && cells(`${first} ${words[0]}`) <= max) first += ` ${words.shift()}`

  return [cut(first, max), ...(words.length > 0 ? [cut(words.join(' '), max)] : [])]
}

const UP = 1
const DOWN = 2
const LEFT = 4
const RIGHT = 8
const GLYPHS: Record<number, string> = {
  [UP]: '│', [DOWN]: '│', [UP | DOWN]: '│',
  [LEFT]: '─', [RIGHT]: '─', [LEFT | RIGHT]: '─',
  [DOWN | RIGHT]: '┌', [DOWN | LEFT]: '┐', [UP | RIGHT]: '└', [UP | LEFT]: '┘',
  [UP | DOWN | RIGHT]: '├', [UP | DOWN | LEFT]: '┤',
  [DOWN | LEFT | RIGHT]: '┬', [UP | LEFT | RIGHT]: '┴',
  [UP | DOWN | LEFT | RIGHT]: '┼',
}

/** What stands in a rank: a box, or an arrow on its way past. */
type Item = { half: number; at: number; box?: { box: Box; rows: string[] }; joined: Item[] }
/** The arrows that leave one place in a gap; they share a line until they part. */
type Group = { start: number; ends: number[]; track: number }

const oddHalf = (rows: readonly string[], least = MIN_WIDTH) => (Math.max(least, Math.max(...rows.map(cells)) + 4) | 1) >> 1

const roomBetween = (a: Item, b: Item) => a.half + b.half + 1 + (a.box && b.box ? SIDE_BY_SIDE : 2)

const leftmost = (item: Item) => item.half + (item.box ? BAR : 0)

const widthOf = (rank: readonly Item[]) =>
  rank.reduce((sum, item, i) => sum + (i === 0 ? leftmost(item) : roomBetween(rank[i - 1]!, item)), 0) +
  (rank.at(-1)?.half ?? 0) + 1

/** Moves a rank as near to where its items want to be as their room allows. */
const settle = (rank: readonly Item[], wanted: readonly number[], columns: number) => {
  const offsets: number[] = []
  rank.forEach((item, i) => offsets.push(i === 0 ? 0 : offsets[i - 1]! + roomBetween(rank[i - 1]!, item)))
  const blocks: { sum: number; count: number }[] = []
  wanted.forEach((want, i) => {
    let block = { sum: want - offsets[i]!, count: 1 }
    // Items that would overlap move as one, to the middle of what they want.
    while (blocks.length > 0 && blocks.at(-1)!.sum / blocks.at(-1)!.count >= block.sum / block.count) {
      const last = blocks.pop()!
      block = { sum: last.sum + block.sum, count: last.count + block.count }
    }
    blocks.push(block)
  })
  const low = leftmost(rank[0]!)
  const high = columns - 1 - rank.at(-1)!.half - offsets.at(-1)!
  let i = 0
  for (const block of blocks)
    for (let n = 0; n < block.count; n++, i++)
      rank[i]!.at = Math.round(Math.min(high, Math.max(low, block.sum / block.count))) + offsets[i]!
}

/** Rows for the sideways parts of a gap, so that no two groups share a line. */
const giveTracks = (groups: readonly Group[]) => {
  const span = (g: Group) => [Math.min(g.start, ...g.ends), Math.max(g.start, ...g.ends)] as const
  const turning = groups.filter(g => g.ends.some(end => end !== g.start)).sort((a, b) => span(a)[0] - span(b)[0])
  const given = new Set<Group>()
  const give = (group: Group, asking: readonly Group[]) => {
    if (given.has(group) || asking.includes(group)) return
    // One that starts where this one ends has to turn away above it.
    const above = turning.filter(other => other !== group && group.ends.includes(other.start))
    for (const other of above) give(other, [...asking, group])
    group.track = Math.max(0, ...above.filter(other => given.has(other)).map(other => other.track + 1))
    const [left, right] = span(group)
    const isTaken = () =>
      [...given].some(o => o.track === group.track && span(o)[0] <= right && left <= span(o)[1])
    while (isTaken()) group.track++
    given.add(group)
  }
  for (const group of turning) give(group, [])
}

type Point = { x: number; y: number }

/**
 * Boxes in the order they came, left to right and row by row, as many as fit whole in `room`.
 * One that is joined to a box of the row opens the next, as arrows run between rows.
 */
const inRows = (map: WayMap, columns: number, room: number, foot: (box: Box, max: number) => string): Map<string, Point> => {
  const rows: { boxes: Box[]; width: number }[] = []
  for (const box of map.boxes) {
    const row = rows.at(-1)
    const width = 2 * oddHalf([...labelRows(box.label, MOST), foot(box, MOST)], MIN_IN_ORDER) + 1
    const isJoined = row?.boxes.some(one => map.arrows.some(({ from, to }) => (from === one.id && to === box.id) || (to === one.id && from === box.id)))
    if (!row || isJoined || row.width + SIDE_BY_SIDE + width > room) rows.push({ boxes: [box], width: BAR + width })
    else {
      row.boxes.push(box)
      row.width += SIDE_BY_SIDE + width
    }
  }

  return new Map(rows.flatMap(({ boxes }, y) => boxes.map((box, i) => [box.id, { x: ((i + 0.5) / boxes.length) * columns, y }] as const)))
}

/**
 * The map laid out top to bottom in at most `columns`: along its arrows, or
 * `inOrder` as its boxes came. `undefined` means it does not fit, and the caller
 * shows the list.
 */
export const layoutMap = (
  map: WayMap,
  columns: number,
  foot: (box: Box, max: number) => string = whereOf,
  inOrder = false,
): Layout | undefined => {
  if (!inOrder) return untangled(map, columns, foot)
  // Arrows on their way past need room too: where a row has none left, it takes fewer boxes.
  return fewestTangles([columns, columns * 0.7, 0], room => untangled(map, columns, foot, inRows(map, columns, room, foot)))
}

/** The first drawing with all arrows apart, else the one that comes nearest. */
const fewestTangles = <T>(ways: readonly T[], draw: (way: T) => Layout | undefined): Layout | undefined => {
  let best: Layout | undefined
  for (const way of ways) {
    const drawn = draw(way)
    if (drawn && (!best || drawn.tangles < best.tangles)) best = drawn
    if (best?.tangles === 0) break
  }

  return best
}

// Two arrows that change columns in one gap can block each other. Another start for those that climb frees them.
const untangled = (map: WayMap, columns: number, foot: (box: Box, max: number) => string, rows?: ReadonlyMap<string, Point>) =>
  fewestTangles(CLIMBS, climb => placeMap(map, columns, foot, climb, rows))

const placeMap = (
  map: WayMap,
  columns: number,
  foot: (box: Box, max: number) => string,
  climb: number,
  rows?: ReadonlyMap<string, Point>,
): Layout | undefined => {
  // dagre picks the ranks and the order in each. The columns are ours, so that
  // a rank can use the whole width, and so are the rows between the ranks.
  const graph = new graphlib.Graph({ multigraph: true })
  graph.setGraph({ rankdir: 'TB', nodesep: SIDE_BY_SIDE, edgesep: 2, ranksep: 4, marginx: 0, marginy: 0 })
  graph.setDefaultEdgeLabel(() => ({}))
  for (const box of map.boxes) graph.setNode(box.id, { width: MIN_WIDTH, height: 4 })
  const drawn: { arrow: Arrow; index: number }[] = []
  map.arrows.forEach((arrow, index) => {
    if (arrow.from === arrow.to) return
    graph.setEdge(arrow.from, arrow.to, {}, String(index))
    drawn.push({ arrow, index })
  })
  if (!rows) dagre(graph)
  const placeOf = (id: string): Point => rows?.get(id) ?? graph.node(id)

  const levels = [...new Set(map.boxes.map(box => placeOf(box.id).y))].sort((a, b) => a - b)
  const rankOf = (id: string) => levels.indexOf(placeOf(id).y)
  const ranks: Item[][] = levels.map(() => [])
  const items = new Map<string, Item>()
  for (const box of map.boxes) {
    const item: Item = { half: 0, at: placeOf(box.id).x, box: { box, rows: [] }, joined: [] }
    items.set(box.id, item)
    ranks[rankOf(box.id)]!.push(item)
  }
  const paths = drawn.map(({ arrow, index }) => {
    const isBack = rankOf(arrow.from) > rankOf(arrow.to)
    const [upper, lower] = isBack ? [arrow.to, arrow.from] : [arrow.from, arrow.to]
    const [top, bottom] = [rankOf(upper), rankOf(lower)]
    const points: Point[] = (rows ? [placeOf(upper), placeOf(lower)] : [...graph.edge(arrow.from, arrow.to, String(index)).points]).sort((a, b) => a.y - b.y)
    const stops: Item[] = [items.get(upper)!]
    for (let rank = top + 1; rank < bottom; rank++) {
      const y = levels[rank]!
      const next = Math.max(1, points.findIndex(p => p.y >= y))
      const [a, b] = [points[next - 1]!, points[next] ?? points[next - 1]!]
      const at = b.y === a.y ? a.x : a.x + ((b.x - a.x) * (y - a.y)) / (b.y - a.y)
      const past: Item = { half: 0, at, joined: [] }
      ranks[rank]!.push(past)
      stops.push(past)
    }
    stops.push(items.get(lower)!)
    stops.slice(1).forEach((stop, i) => {
      stop.joined.push(stops[i]!)
      stops[i]!.joined.push(stop)
    })

    return { arrow, index, isBack, upper, top, bottom, stops, start: 0, end: 0 }
  })
  for (const rank of ranks) {
    rank.sort((a, b) => a.at - b.at)
    // Each rank cuts its own text, and no harder than it must.
    for (let max = MOST; max >= LEAST; max--) {
      for (const item of rank) {
        if (!item.box) continue
        const { box } = item.box
        item.box.rows = [...labelRows(box.label, max), foot(box, max)]
        item.half = oddHalf(item.box.rows, rows ? MIN_IN_ORDER : MIN_WIDTH)
      }
      if (widthOf(rank) <= columns) break
    }
    if (widthOf(rank) > columns) return undefined
    settle(rank, rank.map(item => item.at), columns)
  }
  const pull = (rank: readonly Item[]) =>
    settle(
      rank,
      rank.map(({ at, joined }) => (joined.length === 0 ? at : joined.reduce((sum, one) => sum + one.at, 0) / joined.length)),
      columns,
    )
  for (let round = 0; round < ROUNDS; round++) (round % 2 === 0 ? ranks : [...ranks].reverse()).forEach(pull)
  const edge = Math.min(...ranks.flat().map(item => item.at - leftmost(item)))
  for (const item of ranks.flat()) item.at -= edge

  // Boxes of one rank are equally tall, so that arrows leave from one row.
  const tall = ranks.map(rank => {
    const inner = Math.max(...rank.map(item => item.box?.rows.length ?? 0))
    for (const { box } of rank) while (box && box.rows.length < inner) box.rows.push('')

    return inner + 2
  })

  // An arrow that climbs leaves room for the ones going down.
  for (const path of paths) path.start = path.stops[0]!.at + (path.isBack ? climb : 0)
  const fromOf = (path: (typeof paths)[number], k: number) => (k === 0 ? path.start : path.stops[k]!.at)
  // Each arrow gets its own place on the top border of the box it runs into.
  for (const item of items.values()) {
    const here = paths.filter(path => path.stops.at(-1) === item)
    const before = (path: (typeof paths)[number]) => fromOf(path, path.stops.length - 2)
    here.sort((a, b) => before(a) - before(b))
    const step = Math.max(1, Math.min(4, Math.floor((2 * item.half - 2) / Math.max(1, here.length - 1))))
    const [first, last] = [item.at - item.half + 1, item.at + item.half - 1]
    let free = first
    here.forEach((path, i) => {
      const others = new Set(
        paths.filter(o => o !== path && o.top < path.bottom && o.bottom >= path.bottom)
          .map(o => fromOf(o, path.bottom - 1 - o.top)).filter(x => x !== before(path)),
      )
      const middle = item.at + Math.round((i - (here.length - 1) / 2) * step)
      // Straight down where that is nearly the place anyway.
      const wanted = Math.abs(before(path) - middle) <= 2 ? before(path) : middle
      const room = last - (here.length - 1 - i)
      const choices = Array.from({ length: Math.max(0, room - free + 1) }, (_, n) => free + n)
        .sort((a, b) => Math.abs(a - wanted) - Math.abs(b - wanted))
      path.end = choices.find(x => !others.has(x)) ?? choices[0] ?? last
      free = path.end + 1
    })
  }

  const gaps = ranks.map(() => new Map<string, Group>())
  const groupOf = (path: (typeof paths)[number], k: number) =>
    k > 0 ? `past ${paths.indexOf(path)}` : `${path.isBack ? 'into' : 'from'} ${path.upper}`
  const toOf = (path: (typeof paths)[number], k: number) =>
    k === path.stops.length - 2 ? path.end : path.stops[k + 1]!.at
  for (const path of paths)
    for (let k = 0; k < path.stops.length - 1; k++) {
      const gap = gaps[path.top + k]!
      const group = gap.get(groupOf(path, k)) ?? { start: fromOf(path, k), ends: [], track: 0 }
      group.ends.push(toOf(path, k))
      gap.set(groupOf(path, k), group)
    }
  for (const gap of gaps) giveTracks([...gap.values()])

  const tops: number[] = []
  let y = 0
  ranks.forEach((_, rank) => {
    tops.push(y)
    y += tall[rank]! + 2 + Math.max(1, ...[...gaps[rank]!.values()].map(group => group.track + 1))
  })
  const height = tops.at(-1)! + tall.at(-1)!
  const width = 1 + Math.max(...ranks.flat().map(item => item.at + item.half), ...paths.flatMap(path => [path.start, path.end]))

  // Each group is inked on its own, so that a crossing is not taken for a join.
  type Ink = { bits: number; isSolid: boolean; arrows: number[] }
  const inks = new Map<string, Map<number, Ink>>()
  const heads = new Map<number, string>()
  for (const path of paths) {
    const isSolid = path.arrow.status === 'checked'
    for (let k = 0; k < path.stops.length - 1; k++) {
      const rank = path.top + k
      const key = groupOf(path, k)
      const ink = inks.get(`${rank} ${key}`) ?? new Map<number, Ink>()
      inks.set(`${rank} ${key}`, ink)
      const mark = (row: number, x: number, bits: number) => {
        const old = ink.get(row * width + x)
        ink.set(row * width + x, { bits: (old?.bits ?? 0) | bits, isSolid: isSolid || (old?.isSolid ?? false), arrows: [...new Set([...(old?.arrows ?? []), path.index])] })
      }
      const [from, to] = [fromOf(path, k), toOf(path, k)]
      const first = tops[rank]! + tall[rank]! - 1
      const last = tops[rank + 1]!
      const turn = first + 2 + gaps[rank]!.get(key)!.track
      const isPassing = k < path.stops.length - 2
      mark(first, from, DOWN | (k > 0 ? UP : 0))
      for (let row = first + 1; row < last; row++) if (row !== turn) mark(row, row < turn ? from : to, UP | DOWN)
      mark(turn, from, UP)
      mark(turn, to, DOWN)
      const [left, right] = [Math.min(from, to), Math.max(from, to)]
      for (let x = left; x <= right; x++) mark(turn, x, (x > left ? LEFT : 0) | (x < right ? RIGHT : 0))
      mark(last, to, UP | (isPassing ? DOWN : 0))
      if (isPassing) for (let row = last + 1; row < last + tall[rank + 1]! - 1; row++) mark(row, to, UP | DOWN)
    }
    if (path.isBack) heads.set((tops[path.top]! + tall[path.top]!) * width + path.start, '▲')
    else heads.set((tops[path.bottom]! - 1) * width + path.end, '▼')
  }

  const sheet = Array.from({ length: height }, () => new Array<string>(width).fill(' '))
  const seen = new Map<number, number>()
  const owners = new Map<number, readonly number[]>()
  let tangles = 0
  for (const ink of inks.values())
    for (const [cell, { bits, isSolid, arrows }] of ink) {
      const under = seen.get(cell)
      seen.set(cell, bits)
      if (under !== undefined) {
        const isCrossing = [under, bits].includes(UP | DOWN) && [under, bits].includes(LEFT | RIGHT)
        if (!isCrossing) tangles++
        // The one going down is drawn whole, the other passes behind it.
        else if (under === (UP | DOWN)) continue
      }
      owners.set(cell, arrows)
      const glyph = GLYPHS[bits] ?? ' '
      sheet[Math.floor(cell / width)]![cell % width] = isSolid ? glyph : glyph === '│' ? '╎' : glyph === '─' ? '╌' : glyph
    }
  for (const [cell, head] of heads) sheet[Math.floor(cell / width)]![cell % width] = head

  const boxes = ranks.flatMap((rank, r) =>
    rank.flatMap(({ at, half, box }) =>
      box ? [{ box: box.box, rows: box.rows, x: at - half, y: tops[r]!, width: 2 * half + 1 }] : [],
    ),
  )

  return { width, height, boxes, lines: sheet.map(row => row.join('').trimEnd()), owners, tangles }
}
