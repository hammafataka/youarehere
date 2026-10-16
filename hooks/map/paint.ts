import type { Box } from '../../types'
import type { Layout } from './layout'
import { boxRows } from './render'

/** The drawing as plain characters, boxes over arrows. */
export const painted = (layout: Layout, isLoose: (box: Box) => boolean): string => {
  const rows = Array.from({ length: layout.height }, (_, i) => [...(layout.lines[i] ?? '').padEnd(layout.width)])
  for (const one of layout.boxes) {
    const under = rows[one.y + one.rows.length + 1]!
    const ports = under.flatMap((c, x) => (c !== ' ' && x > one.x && x < one.x + one.width - 1 ? [x - one.x] : []))
    boxRows(one, { top: '', bottom: '' }, isLoose(one.box), ports).forEach((row, r) =>
      // One entry holds the whole row of the box, so a wide character moves nothing behind it.
      rows[one.y + r]!.splice(one.x, one.width, row, ...new Array<string>(one.width - 1).fill('')),
    )
  }

  return rows.map(row => row.join('').trimEnd()).join('\n')
}
