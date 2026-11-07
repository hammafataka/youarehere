import type { Box, Ran, Ref, WayMap } from '../../types'
import { readFunctions, type Func } from '../map/code'
import { blockAt } from '../map/saved'
import type { Cover } from './cover'

const lineStart = (source: string, line: number): number => {
  let at = 0
  for (let i = 1; i < line; i++) at = source.indexOf('\n', at) + 1 || source.length

  return at
}

const ran = (counts: readonly (number | undefined)[], isCounted: boolean): Ran | undefined => {
  if (counts.length === 0) return undefined
  if (counts.some(count => (count ?? 0) > 0)) return { isRun: true, ...(counts.length === 1 && isCounted ? { times: counts[0]! } : {}) }

  // Only what was counted can be said not to have run.
  return counts.every(count => count === 0) ? { isRun: false } : undefined
}

/** The functions a place in the code is about: those that start on its line or in its block, else the one around it. */
export const functionsAt = (source: string, all: readonly Func[], line: number): Func[] => {
  const from = lineStart(source, line)
  const end = source.indexOf('\n', from) < 0 ? source.length : source.indexOf('\n', from)
  const here = all.find(one => one.from >= from && one.from <= end)
  if (here) return [here]
  const to = from + blockAt(source, line).length
  const inside = all.filter(one => one.from >= from && one.to <= to)
  const outer = inside.filter(one => !inside.some(other => other !== one && other.from <= one.from && one.to <= other.to))
  if (outer.length > 0) return outer
  const around = all.filter(one => one.from <= from && end <= one.to).at(-1)

  return around ? [around] : []
}

/** What a run says about the boxes and arrows of a map. What nobody counted is left out. */
export const marksOf = (
  map: WayMap, sources: ReadonlyMap<string, string>, covers: ReadonlyMap<string, Cover>, isCounted: boolean,
): { boxes: Record<string, Ran>; arrows: (boolean | null)[] } => {
  const known = (path: string) => {
    const [source, cover] = [sources.get(path), covers.get(path)]
    const all = source === undefined ? undefined : readFunctions(path, source)

    return source === undefined || !cover || !all ? undefined : { source, cover, all }
  }
  const boxOf = (box: Box): Ran | undefined => {
    if (box.ref?.line !== undefined) {
      const file = box.status === 'checked' ? known(box.ref.path) : undefined

      return file && ran(functionsAt(file.source, file.all, box.ref.line).map(file.cover.calls), isCounted)
    }
    const files = box.files.map(known)
    const counts = files.flatMap(file => (file ? file.all.map(file.cover.calls) : [undefined]))
    const all = ran(counts, isCounted)

    return all?.isRun ? { isRun: true } : all
  }
  const arrowOf = (ref: Ref | undefined, isChecked: boolean): boolean | null => {
    const file = ref?.line !== undefined && isChecked ? known(ref.path) : undefined
    if (!file || !ref) return null
    const from = lineStart(file.source, ref.line!)
    const text = file.source.slice(from).split('\n', 1)[0]!
    const name = ref.symbol?.replace(/\(.*$/s, '').split(/::|->|[.#]/).filter(part => part !== '').at(-1) ?? ''
    const at = from + Math.max(name === '' ? -1 : text.indexOf(name), text.search(/\S/), 0)
    // Outside of every function the line ran because the file was loaded.
    const around = file.all.filter(one => one.body <= at && at < one.to).at(-1)
    if (!around) return null
    if (file.cover.calls(around) === 0) return false
    const count = file.cover.at(at)

    return count === undefined ? null : count > 0
  }
  const boxes: Record<string, Ran> = {}
  for (const box of map.boxes) {
    const one = boxOf(box)
    if (one) boxes[box.id] = one
  }

  return { boxes, arrows: map.arrows.map(arrow => arrowOf(arrow.ref, arrow.status === 'checked')) }
}
