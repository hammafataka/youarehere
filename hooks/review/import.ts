import type { FileChange, Ref, Review, WayMap } from '../../types'
import { parseMap } from '../map/check'
import { cut } from '../map/width'
import { repoPath } from '../plan/approve'
import { parseReview } from './changes'

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const isCommit = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-f]{40,64}$/.test(v)
const KINDS: readonly unknown[] = ['new', 'change', 'removed', 'renamed']
/** Somebody else chose these words. They get the room of a word, not of a message. */
const [LABEL, TITLE, WHY, BRANCH] = [60, 80, 300, 100]

/**
 * Reads the map out of a pull request's description. Anybody who can edit that
 * text can write it, so it is believed as little as what Claude sends: every
 * status starts as a guess, and a path that leads out of the repo is dropped.
 */
export const readMap = (body: string, id: string, root: string): { map: WayMap; review: Review } | { error: string } => {
  const [, json] = /<!-- youarehere:data (\{[^\n]*\}) -->/.exec(body) ?? []
  if (json === undefined) return { error: 'has no You Are Here map to open.' }
  const broken = { error: 'has a You Are Here map that cannot be read.' }
  let raw: unknown
  try {
    raw = JSON.parse(json)
  } catch {
    return broken
  }
  if (!isRecord(raw) || !isRecord(raw.review) || !isCommit(raw.review.from) || !isCommit(raw.review.head)) return broken
  const parsed = parseMap(raw, id)
  if ('errors' in parsed) return broken
  const inside = (paths: readonly string[]) => paths.flatMap(path => repoPath(root, path) ?? [])
  const placed = <T extends { ref?: Ref }>({ ref, ...one }: T) => {
    const path = ref && repoPath(root, ref.path)

    return { ...one, ...(ref && path !== undefined ? { ref: { ...ref, path } } : {}) }
  }
  const map: WayMap = {
    version: 1, id, title: cut(parsed.map.title, TITLE),
    boxes: parsed.map.boxes.map(box => ({ ...placed(box), label: cut(box.label, LABEL), files: inside(box.files) })),
    arrows: parsed.map.arrows.map(arrow => ({ ...placed(arrow), ...(arrow.label === undefined ? {} : { label: cut(arrow.label, LABEL) }) })),
  }
  const files = (Array.isArray(raw.review.files) ? raw.review.files : []).flatMap((one): FileChange[] => {
    if (!isRecord(one) || typeof one.path !== 'string' || !KINDS.includes(one.kind)) return []
    const [path] = inside([one.path])
    const [was] = typeof one.was === 'string' ? inside([one.was]) : []
    const count = (n: unknown) => (typeof n === 'number' && n >= 0 ? Math.floor(n) : 0)

    return path === undefined ? [] : [{ path, kind: one.kind as FileChange['kind'], ...(was === undefined ? {} : { was }), added: count(one.added), gone: count(one.gone) }]
  })
  const groups = parseReview(raw.review, files, map, root)
  if ('errors' in groups) return broken
  const base = typeof raw.review.base === 'string' ? cut(raw.review.base.replace(/[\u0000-\u001f\u007f-\u009f]+/g, ' '), BRANCH) : '?'

  return {
    map,
    review: {
      base, from: raw.review.from, head: raw.review.head, files, ...groups,
      changes: groups.changes.map(change => ({ ...change, why: cut(change.why, WHY) })),
    },
  }
}
