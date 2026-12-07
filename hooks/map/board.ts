import type { Board, Box, View, WayMap } from '../../types'
import type { RawMap } from './check'

export const MOST_WORDS = 400

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const records = (v: unknown) => (Array.isArray(v) ? v.filter(isRecord) : [])
const joins = (one: { from?: unknown; to?: unknown; label?: unknown }) => JSON.stringify([one.from, one.to, one.label ?? ''])

/** The map so far with one step on top. A box that is sent again takes its old place. */
export const withStep = (old: WayMap | undefined, raw: RawMap): RawMap => {
  const sent = new Map(records(raw.boxes).map(box => [box.id, box]))
  const boxes = [...(old?.boxes ?? []).map(box => sent.get(box.id) ?? box), ...[...sent.values()].filter(box => !old?.boxes.some(one => one.id === box.id))]
  const known = new Set((old?.arrows ?? []).map(joins))
  const arrows = [...(old?.arrows ?? []), ...records(raw.arrows).filter(arrow => !known.has(joins(arrow)))]

  return { title: old?.title ?? raw.title, boxes, arrows }
}

const lastOf = (board: Board) => board.steps.length - 1

/** The step the person looks at, from 0. */
export const stepOf = (board: Board): number => Math.min(board.at ?? lastOf(board), lastOf(board))

/** The step a box came with, from 0. */
export const cameWith = (board: Board, box: number): number => board.steps.findIndex(step => box < step.boxes)

/** Looks at one step. Who looks at the last one goes along with those that come. */
export const lookAt = (board: Board, step: number): Board => {
  const at = Math.max(0, step)

  return { steps: board.steps, ...(at >= lastOf(board) ? {} : { at }) }
}

/** What a step brought: the place of the first, and the place after the last. */
export const broughtBy = (board: Board, step: number, what: 'boxes' | 'arrows'): [number, number] => [
  board.steps[step - 1]?.[what] ?? 0,
  board.steps[step]?.[what] ?? 0,
]

/** The boxes a step is about: its own, else those its arrows join, else the last one drawn before it. */
export const boxesOf = (map: WayMap, board: Board, step: number): string[] => {
  const [from, to] = broughtBy(board, step, 'boxes')
  if (to > from) return map.boxes.slice(from, to).map(box => box.id)
  const joined = map.arrows.slice(...broughtBy(board, step, 'arrows')).flatMap(arrow => [arrow.from, arrow.to])

  return joined.length > 0 ? [...new Set(joined)] : map.boxes.slice(Math.max(0, to - 1), to).map(box => box.id)
}

/** The box the keys act on. */
export const chosen = ({ map, board, selected }: Pick<View, 'map' | 'board' | 'selected'>): Box | undefined => {
  const find = (id: string | undefined) => map?.boxes.find(box => box.id === id)

  return find(selected) ?? (map && board ? find(boxesOf(map, board, stepOf(board))[0]) : undefined) ?? map?.boxes[0]
}

/** Goes to a box, and on a board to the step it came with. */
export const goTo = (view: View, id: string): View => {
  const at = view.board && view.map ? cameWith(view.board, view.map.boxes.findIndex(box => box.id === id)) : -1

  return { ...view, selected: id, ...(view.board && at >= 0 ? { board: lookAt(view.board, at) } : {}) }
}

/** Goes to the next step or the one before, and to the first box it is about. */
export const walked = (view: View, by: number): View => {
  if (!view.board || !view.map) return view
  const board = lookAt(view.board, stepOf(view.board) + by)
  const [first] = boxesOf(view.map, board, stepOf(board))

  return { ...view, board, ...(first === undefined ? {} : { selected: first }) }
}

/** Where the arrow keys stop: at each box in the order of the steps, and once at a step that brought none. */
const stopsOf = (map: WayMap, board: Board): { step: number; box: string }[] =>
  board.steps.flatMap((_, step) => {
    const [from, to] = broughtBy(board, step, 'boxes')

    return (to > from ? map.boxes.slice(from, to).map(box => box.id) : boxesOf(map, board, step).slice(0, 1)).map(box => ({ step, box }))
  })

/** Goes one box on or back. At either end the view stays the same one. */
export const strolled = (view: View, by: 1 | -1): View => {
  if (!view.board || !view.map) return view
  const stops = stopsOf(view.map, view.board)
  const [here, id] = [stepOf(view.board), chosen(view)?.id]
  const own = stops.findIndex(stop => stop.step === here && stop.box === id)
  const next = stops[(own < 0 ? stops.findIndex(stop => stop.step === here) : own) + by]

  return next ? { ...view, board: lookAt(view.board, next.step), selected: next.box } : view
}
