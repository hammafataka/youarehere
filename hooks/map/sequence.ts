import type { WayMap } from '../../types'
import { BAR, whereOf, type Placed } from './layout'
import { cells, cut } from './width'

/** A sequence diagram: boxes across the top, one message under another. */
export type Sequence = { width: number; height: number; boxes: Placed[]; lines: string[] }

/** How hard to cut a label, and the room between boxes: the first that fits. */
const SIZES = [[24, 2], [14, 2], [9, 2], [9, 0], [7, 0]] as const

const place = (map: WayMap, max: number, gap: number): Sequence => {
  const steps = map.steps ?? []
  const used = map.boxes
  let x = BAR
  const boxes = used.map(box => {
    const label = cut(box.label, max)
    const where = box.status === 'guess' ? 'a guess' : whereOf(box, max)
    const width = Math.max(Math.min(13, max + 4), Math.max(cells(label), cells(where)) + 4) | 1
    const placed: Placed = { box, x, y: 0, width, rows: [label, where] }
    x += width + gap + BAR

    return placed
  })
  const life = new Map(boxes.map(one => [one.box.id, one.x + (one.width - 1) / 2]))
  const right = Math.max(...boxes.map(one => one.x + one.width))
  const rows: string[][] = []
  const lifeline = () => {
    const row = new Array<string>(right + 1).fill(' ')
    for (const column of life.values()) row[column] = '│'
    rows.push(row)

    return row
  }
  const write = (row: string[], at: number, text: string, end: number) => {
    let column = at
    for (const char of cut(text, Math.max(0, end - at))) {
      const wide = cells(char)
      if (wide === 0) continue
      row[column] = char
      if (wide === 2) row[column + 1] = ''
      column += wide
    }
  }
  for (let i = 0; i < 4; i++) lifeline()
  steps.forEach((step, i) => {
    const [from, to] = [life.get(step.from)!, life.get(step.to)!]
    const dash = step.status === 'checked' ? '─' : '╌'
    const words = `${i + 1} ${step.label}`
    if (from === to) {
      // The widest free side takes a call a box makes to itself.
      const row = lifeline()
      write(row, from + 2, `↺ ${words}`, right)

      return
    }
    const [left, end] = [Math.min(from, to), Math.max(from, to)]
    // A label keeps to its own arrow's span, on as many rows as it needs.
    const room = end - left - 3
    for (const part of wrapped(words, room)) write(lifeline(), left + 2, part, end)
    const row = lifeline()
    for (let c = left + 1; c < end; c++) row[c] = dash
    if (to > from) row[end - 1] = '►'
    else row[left + 1] = '◄'
  })
  lifeline()

  return { width: right + 1, height: rows.length, boxes, lines: rows.map(row => row.join('').trimEnd()) }
}

export const wrapped = (text: string, room: number): string[] => {
  const lines: string[] = []
  let line = ''
  for (const word of text.split(' ')) {
    const next = line === '' ? word : `${line} ${word}`
    if (cells(next) <= room) line = next
    else {
      if (line !== '') lines.push(line)
      line = cut(word, room)
    }
  }

  return line === '' ? lines : [...lines, line]
}

/** `undefined` where the map has no steps, or its boxes do not fit across. */
export const layoutSteps = (map: WayMap, columns: number): Sequence | undefined => {
  if (!map.steps) return undefined
  for (const [max, gap] of SIZES) {
    const drawn = place(map, max, gap)
    if (drawn.width <= columns) return drawn
  }

  return undefined
}
