import type { Board, View, WayMap } from '../../types'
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

/** The step on screen, from 0. */
export const stepOf = (board: Board): number => Math.min(board.at ?? lastOf(board), lastOf(board))

/** How much of the map is on screen. */
export const shownOf = ({ board }: Pick<View, 'board'>) => board?.steps[stepOf(board)]

/** The step a box came with, from 0. */
export const cameWith = (board: Board, box: number): number => board.steps.findIndex(step => box < step.boxes)

export const moved = (board: Board, by: number): Board => {
  const at = Math.max(0, stepOf(board) + by)

  return { steps: board.steps, ...(at >= lastOf(board) ? {} : { at }) }
}

/** The map as it was at the step on screen. */
export const mapAt = ({ map, board }: Pick<View, 'map' | 'board'>): WayMap | undefined => {
  const shown = shownOf({ ...(board ? { board } : {}) })

  return map && shown ? { ...map, boxes: map.boxes.slice(0, shown.boxes), arrows: map.arrows.slice(0, shown.arrows) } : map
}
