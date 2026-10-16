import type { Change, FileChange, Review, WayMap } from '../../types'
import { repoPath } from '../plan/approve'

const KINDS: Record<string, FileChange['kind']> = { A: 'new', C: 'new', D: 'removed', R: 'renamed' }

/** Reads `git diff -z -M` twice: `--name-status` for the kinds, `--numstat` for the counts. */
export const parseFiles = (status: string, numbers: string): FileChange[] => {
  const counts = new Map<string, { added: number; gone: number }>()
  const parts = numbers.split('\0')
  for (let i = 0; i < parts.length; i++) {
    const [, added, gone, path] = /^(\d+|-)\t(\d+|-)\t([^]*)$/.exec(parts[i]!) ?? []
    if (path === undefined) continue
    // A rename has an empty path here, and its old and new one follow.
    const name = path === '' ? parts[(i += 2)]! : path
    counts.set(name, { added: Number(added) || 0, gone: Number(gone) || 0 })
  }
  const files: FileChange[] = []
  const words = status.split('\0')
  for (let i = 0; i + 1 < words.length; ) {
    const letter = words[i++]![0]!
    const was = letter === 'R' || letter === 'C' ? words[i++] : undefined
    const path = words[i++]!
    files.push({ path, kind: KINDS[letter] ?? 'change', ...(letter === 'R' ? { was: was! } : {}), ...(counts.get(path) ?? { added: 0, gone: 0 }) })
  }

  return files
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const text = (v: unknown): string => (typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f-\u009f]+/g, ' ').trim() : '')
const list = (v: unknown): Record<string, unknown>[] => (Array.isArray(v) ? v.filter(isRecord) : [])

export type RawReview = { changes?: unknown; routine?: unknown }

/** Claude groups the files. Which files, and what happened to them, only git says. */
export const parseReview = (
  raw: RawReview, files: readonly FileChange[], map: WayMap, root: string,
): Pick<Review, 'changes' | 'routine' | 'missing'> | { errors: string[] } => {
  const errors: string[] = []
  const known = new Map(files.flatMap(file => [[file.path, file] as const, ...(file.was === undefined ? [] : [[file.was, file] as const])]))
  const read = (given: unknown): FileChange[] => {
    const found = new Set<FileChange>()
    for (const one of Array.isArray(given) ? given.map(text) : []) {
      const file = known.get(repoPath(root, one) ?? one)
      if (file) found.add(file)
      else if (one !== '') errors.push(`"${one}" did not change on this branch; a box that stays the same needs no entry in changes`)
    }

    return [...found]
  }
  const changes: Change[] = []
  for (const one of list(raw.changes)) {
    const box = text(one.box)
    const why = text(one.why)
    if (!map.boxes.some(({ id }) => id === box)) errors.push(`changes names no box: "${box}"`)
    if (why === '') errors.push(`the change of "${box}" needs a why`)
    const its = read(one.files)
    if (its.length === 0) errors.push(`the change of "${box}" lists no changed file`)
    const kind = its.every(file => file.kind === 'new') ? 'new' : its.every(file => file.kind === 'removed') ? 'removed' : 'change'
    const same = changes.find(change => change.box === box)
    if (same) errors.push(`"${box}" is in changes twice`)
    changes.push({ box, kind, files: its.map(file => file.path), why })
  }
  const onMap = new Set(changes.flatMap(change => change.files))
  const routine = list(raw.routine)
    .map(one => ({ label: text(one.label) || 'Routine', files: read(one.files).map(file => file.path).filter(path => !onMap.has(path)) }))
    .filter(one => one.files.length > 0)
  if (errors.length > 0) return { errors: [...new Set(errors)] }
  const grouped = new Set([...onMap, ...routine.flatMap(one => one.files)])

  return { changes, routine, missing: files.map(file => file.path).filter(path => !grouped.has(path)) }
}
