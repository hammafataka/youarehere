import type { Plan } from '../../types'

/** Windows spells the same path with `\`. */
export const slashed = (path: string): string => (/^[A-Za-z]:|^\\\\|^[^/]*\\/.test(path) ? path.replace(/\\/g, '/') : path)

export const isAbsolute = (path: string): boolean => /^(\/|[A-Za-z]:\/)/.test(path)

/** Folds `.` and `..` by spelling alone; `..` above the start is kept. */
export const folded = (path: string): string => {
  const head = /^(\/|[A-Za-z]:\/)/.exec(path)?.[0] ?? ''
  const parts: string[] = []
  for (const part of path.slice(head.length).split('/')) {
    if (part === '' || part === '.') continue
    if (part === '..' && parts.length > 0 && parts.at(-1) !== '..') parts.pop()
    else if (part === '..' && head !== '') continue
    else parts.push(part)
  }

  return head + parts.join('/')
}

/**
 * Whether a spelling can be placed at all. A tool may read `~`, a trimmed
 * space or a network path its own way, so those are refused, not guessed at.
 */
export const isPlaceable = (path: string): boolean =>
  path !== '' &&
  path === path.trim() &&
  !path.includes('\0') &&
  !path.startsWith('~') &&
  !/^[\\/]{2}/.test(path) &&
  !/^[A-Za-z]:(?![\\/])/.test(path) &&
  !/[\\/]$/.test(path)

/** The key two spellings of one file share. */
export const keyOf = (path: string, isCaseBlind: boolean): string => {
  const plain = path.normalize('NFC')

  return isCaseBlind ? plain.toLowerCase() : plain
}

/** `path` as seen from `root`; `undefined` when it is outside. Both real. */
export const within = (root: string, path: string, isCaseBlind: boolean): string | undefined => {
  const base = root.replace(/\/$/, '')
  const isUnder = keyOf(path, isCaseBlind).startsWith(`${keyOf(base, isCaseBlind)}/`)
  if (!isUnder) return undefined
  // Same number of segments whatever the case or the accents' spelling.
  const depth = base.split('/').length

  return path.split('/').slice(depth).join('/')
}

export const planFiles = (plan: Plan): string[] => [...new Set(plan.changes.flatMap(change => change.files))]

export const isInPlan = (plan: Plan, rel: string, isCaseBlind: boolean): boolean =>
  planFiles(plan).some(file => keyOf(file, isCaseBlind) === keyOf(rel, isCaseBlind))
