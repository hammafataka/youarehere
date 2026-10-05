/** What git says of the working folder at one moment. */
export type Snapshot = {
  /** The commit, or the empty tree in a repo with none. */
  head: string
  /** Every file that differs from the commit, with its content's id. */
  dirty: ReadonlyMap<string, string>
}

/** A file's content id in two commits; `ABSENT` where it does not exist. */
export type Moved = ReadonlyMap<string, { before: string; after: string }>

export const ABSENT = 'absent'
const CLEAN = 'clean'

export type StatusEntry = { path: string; isGone: boolean; isFolder: boolean }

/** Reads `git status --porcelain -z --no-renames`. */
export const parseStatus = (out: string): StatusEntry[] =>
  out
    .split('\0')
    .filter(line => line.length > 3)
    .map(line => {
      const path = line.slice(3)
      const [index, tree] = [line[0], line[1]]

      return {
        path: path.replace(/\/$/, ''),
        isGone: tree === 'D' || (index === 'D' && tree === ' '),
        isFolder: path.endsWith('/'),
      }
    })

/** Reads `git diff --raw -z --no-abbrev --no-renames`. */
export const parseRaw = (out: string): Moved => {
  const parts = out.split('\0')
  const moved = new Map<string, { before: string; after: string }>()
  for (let i = 0; i + 1 < parts.length; i += 2) {
    const [, , before = '', after = ''] = parts[i]!.split(' ')
    const id = (sha: string) => (/^0+$/.test(sha) ? ABSENT : sha)
    moved.set(parts[i + 1]!, { before: id(before), after: id(after) })
  }

  return moved
}

/**
 * The files whose content differs between two moments. A commit alone changes
 * no content; a second edit of a file that was dirty before does.
 */
export const changedPaths = (before: Snapshot, after: Snapshot, moved: Moved): string[] => {
  const paths = new Set([...before.dirty.keys(), ...after.dirty.keys(), ...moved.keys()])

  return [...paths]
    .filter(path => {
      const was = before.dirty.get(path) ?? moved.get(path)?.before ?? CLEAN
      const is = after.dirty.get(path) ?? moved.get(path)?.after ?? CLEAN

      return was !== is
    })
    .sort()
}

/** A command that may go on writing after its call has returned. */
export const staysBehind = (e: { run_in_background?: unknown; command?: unknown }): boolean =>
  e.run_in_background === true ||
  (typeof e.command === 'string' && /(^|[^&>|\\])&\s*($|[\n;)}]|[^&>\s])|\b(nohup|disown|setsid)\b/.test(e.command))
