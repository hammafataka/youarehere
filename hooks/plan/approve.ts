import type { Box, Change, FenceRecord, Plan, WayMap } from '../../types'
import { parseMap, type RawMap } from '../map/check'
import { folded, isAbsolute, slashed, within } from '../fence/paths'

export type RawPlan = RawMap & { name?: unknown; task?: unknown; changes?: unknown }

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const text = (v: unknown): string => (typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f-\u009f]+/g, ' ').trim() : '')

/** A path Claude wrote, as a repo path; `undefined` when it leaves the repo. */
export const repoPath = (root: string, path: string): string | undefined => {
  const plain = folded(slashed(path))
  const rel = isAbsolute(plain) ? within(root, plain, false) : plain

  return rel === undefined || rel === '' || rel.startsWith('..') ? undefined : rel
}

/** The same map with every path as a repo path, where it is one. */
export const inRepo = (map: WayMap, root: string): WayMap => {
  const fix = (path: string) => repoPath(root, path) ?? path
  const ref = <T extends { ref?: { path: string } }>(one: T): T =>
    one.ref ? { ...one, ref: { ...one.ref, path: fix(one.ref.path) } } : one

  return {
    ...map,
    boxes: map.boxes.map(box => ({ ...ref(box), files: box.files.map(fix) })),
    arrows: map.arrows.map(ref),
    ...(map.steps ? { steps: map.steps.map(ref) } : {}),
  }
}

/** Reads a plan Claude proposed. It is always a draft. */
export const parsePlan = (raw: RawPlan, id: string, root: string): { plan: Plan } | { errors: string[] } => {
  const name = text(raw.name)
  const drafted = parseMap({ ...raw, title: text(raw.title) || name }, id)
  const errors = 'errors' in drafted ? [...drafted.errors] : []
  if (name === '') errors.push('name is missing')
  const ids = new Set('map' in drafted ? drafted.map.boxes.map(box => box.id) : [])
  const changes: Change[] = []
  for (const one of Array.isArray(raw.changes) ? raw.changes : []) {
    if (!isRecord(one)) continue
    const box = text(one.box)
    const why = text(one.why)
    const kind = one.kind
    if ('map' in drafted && !ids.has(box)) errors.push(`a change names no box: "${box}"`)
    if (changes.some(change => change.box === box)) errors.push(`box "${box}" has two changes, put its files in one`)
    if (kind !== 'change' && kind !== 'new') errors.push(`the change of "${box}" needs kind "change" or "new"`)
    if (why === '') errors.push(`the change of "${box}" needs a why`)
    const files: string[] = []
    for (const given of (Array.isArray(one.files) ? one.files : []).map(text)) {
      const path = repoPath(root, given)
      if (given === '' || /[*?]/.test(given) || given.endsWith('/')) errors.push(`"${given}" is no exact file`)
      else if (path === undefined) errors.push(`"${given}" is outside the repo`)
      else files.push(path)
    }
    if (files.length === 0) errors.push(`the change of "${box}" lists no files`)
    changes.push({ box, kind: kind === 'new' ? 'new' : 'change', files: [...new Set(files)], why })
  }
  if (changes.length === 0) errors.push('changes is empty, so nothing could be edited')
  if (errors.length > 0 || !('map' in drafted)) return { errors: [...new Set(errors)] }

  return {
    plan: { version: 1, name, task: text(raw.task) || name, map: inRepo(drafted.map, root), changes, state: 'draft' },
  }
}

export const approved = (draft: Plan, approvedAt: string): Plan => ({
  ...draft,
  approvedAt,
  state: 'approved',
})

const nameOf = (path: string) => path.slice(path.lastIndexOf('/') + 1)

/** The plan with files the person added when Claude was stopped at them. */
export const withFiles = (plan: Plan, files: readonly string[], approvedAt: string): Plan => {
  let next = plan
  for (const file of files) {
    if (next.changes.some(change => change.files.includes(file))) continue
    const owner = next.map.boxes.find(box => box.files.includes(file))
    let box: Box
    if (owner) box = owner
    else {
      let n = next.map.boxes.length + 1
      while (next.map.boxes.some(one => one.id === `added-${n}`)) n++
      box = { id: `added-${n}`, label: nameOf(file), files: [file], ref: { path: file }, status: 'checked' }
    }
    const old = next.changes.find(change => change.box === box.id)
    const change: Change = old
      ? { ...old, files: [...old.files, file] }
      : { box: box.id, kind: 'change', files: [file], why: 'Added by you while Claude was working' }
    next = {
      ...next,
      map: owner ? next.map : { ...next.map, boxes: [...next.map.boxes, box] },
      changes: old ? next.changes.map(one => (one === old ? change : one)) : [...next.changes, change],
    }
  }

  return { ...next, approvedAt }
}

export const recordOf = (plan: Plan, extras: string[] = []): FenceRecord => ({
  plan,
  isOn: true,
  extras,
})
