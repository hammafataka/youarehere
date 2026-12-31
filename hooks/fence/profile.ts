import { keyOf } from './paths'

/** A name that is ignored everywhere below a folder. */
export type Ignored = { folder: string; name: string }

export type Block = {
  /** The repo's real path. */
  root: string
  /** Files that exist and that git does not ignore, as repo paths. */
  files: readonly string[]
  /** Ignored files and folders, and repos inside this one: commands may write there. */
  open: readonly string[]
  /** Names the ignore files give, for folders that a build has yet to make. */
  names: readonly Ignored[]
  planned: readonly string[]
  isCaseBlind: boolean
}

/** With more rules than this every command would start noticeably later: 700 take about 150 ms. */
const MOST = 700
/** A rule for a named action beats a later one for `file-write*`, so the exceptions name them too. */
const CHANGE = 'file-write-data file-write-unlink'
/** The working copies that perl and sed make beside a file before they replace it. */
const LETTER = '[A-Za-z0-9]'
const WORK_COPY = `#"/(XX${LETTER.repeat(6)}|sed${LETTER.repeat(6)}|\\.![0-9]+![^/]*)$"`
/** These cannot start inside a block at all: they change user, or bring a sandbox of their own. */
const UNBLOCKED = ['/bin/ps', '/usr/bin/top', '/usr/bin/sudo', '/usr/bin/sandbox-exec']

const quoted = (path: string) => `"${path.replace(/[\\"]/g, '\\$&')}"`
/** For a regular expression, where the path to the repo may hold anything. */
const literally = (text: string) => text.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&')
const foldersOf = (path: string): string[] => {
  const parts = path.split('/').slice(0, -1)

  return parts.map((_, i) => parts.slice(0, i + 1).join('/'))
}

/** The plain names in an ignore file that lies in `folder`. Patterns are left out: those files are guarded a little too much. */
export const ignoredNames = (text: string, folder: string): { names: Ignored[]; open: string[] } => {
  const names: Ignored[] = []
  const open: string[] = []
  for (const line of text.split('\n')) {
    const [, anchor, name] = /^(\/|\*\*\/)?([\w.@+-]+)\/?\s*$/.exec(line) ?? []
    if (name === undefined || /^\.+$/.test(name)) continue
    if (anchor === '/') open.push(folder === '' ? name : `${folder}/${name}`)
    else names.push({ folder, name })
  }

  return { names, open }
}

/**
 * Rules for macOS under which a command cannot change or remove a file outside
 * the plan. New files stay possible: temporary files and build output need
 * them, and the check after the command asks about the rest. A folder with
 * nothing planned in it is one rule, so the size follows the plan and not the
 * repo. `undefined` when no fair set of rules can be made.
 */
export const blockProfile = ({ root, files, open, names, planned, isCaseBlind }: Block): string | undefined => {
  if ([root, ...files, ...open].some(path => /[\u0000-\u001f]/.test(path))) return undefined
  const key = (path: string) => keyOf(path, isCaseBlind)
  const inPlan = new Set(planned.map(key))
  const onTheWay = new Set(planned.flatMap(foldersOf).map(key))
  const folders = new Set<string>()
  const single = new Set<string>()
  const rules: string[] = []
  const at = (path: string) => quoted(path === '' ? root : `${root}/${path}`)
  for (const file of files) {
    if (inPlan.has(key(file)) || file.endsWith('/')) continue
    const folder = foldersOf(file).find(one => !onTheWay.has(key(one)))
    if (folder === undefined) {
      if (!single.has(file)) rules.push(`(literal ${at(file)})`)
      single.add(file)
    } else if (!folders.has(folder)) {
      folders.add(folder)
      rules.push(`(subpath ${at(folder)})`)
    }
    if (rules.length > MOST) return undefined
  }
  const parents = new Set(['', ...[...single, ...folders].flatMap(foldersOf)])
  const inside = [...open, ...files.filter(file => file.endsWith('/'))]
    .map(path => path.replace(/\/$/, ''))
    .filter(path => foldersOf(path).some(one => folders.has(one)))
  if (rules.length + parents.size + inside.length > MOST) return undefined
  const byFolder = new Map<string, Set<string>>()
  // A quote would end the pattern early, and nothing can escape it there.
  for (const { folder, name } of names) if (!`${root}${folder}`.includes('"')) byFolder.set(folder, (byFolder.get(folder) ?? new Set()).add(literally(name)))
  const later = [...byFolder].map(([folder, some]) => `(require-all (subpath ${at(folder)}) (regex #"^${literally(folder === '' ? root : `${root}/${folder}`)}/(.*/)?(${[...some].join('|')})(/.*)?$"))`)
  const guarded = [...folders].map(one => `(subpath ${at(one)})`).join(' ')

  return [
    '(version 1)',
    '(allow default)',
    ...(rules.length > 0 ? [`(deny ${CHANGE}\n${rules.join('\n')}\n)`] : []),
    `(deny file-write-unlink\n${[...parents].map(one => `(literal ${at(one)})`).join('\n')}\n)`,
    ...(guarded === '' ? [] : [`(deny file-write-create (require-all (require-any ${guarded}) (regex ${WORK_COPY})))`]),
    ...(inside.length > 0 ? [`(allow ${CHANGE} file-write-create ${inside.map(one => `(subpath ${at(one)})`).join(' ')})`] : []),
    ...(guarded === '' ? [] : later.map(one => `(allow ${CHANGE} file-write-create ${one})`)),
    // A checkout that is stopped half-way leaves a broken tree. What git changes is compared afterwards.
    `(allow ${CHANGE} file-write-create (require-all (subpath ${at('')}) (process-path-regex #"/git(-[^/]*)?$")))`,
    `(allow process-exec* (with no-sandbox) ${UNBLOCKED.map(one => `(literal ${quoted(one)})`).join(' ')})`,
    '',
  ].join('\n')
}

/** The three ways programs word it: before the file, after it, and Node's, which names the step first. */
const REFUSALS = [
  /\bEPERM: operation not permitted, \w+ (\S.*)$/i,
  /\boperation not permitted:\s+(\S.*)$/i,
  /^(?:.*?:\s+)??([^:]+(?:\(\))?):\s+operation not permitted\b/i,
]

/** What each refusal in the output speaks of. */
const refusalsIn = (output: string): string[] =>
  output.split('\n').flatMap(line => {
    for (const shape of REFUSALS) {
      const [, named] = shape.exec(line) ?? []
      if (named !== undefined) return [named]
    }

    return []
  })

export const wasRefused = (output: string): boolean => refusalsIn(output).length > 0

/** The guarded files a command's error speaks of. When it names only a step, such as `rename()`, the command names the file. */
export const refusedFiles = (output: string, command: string, root: string, files: readonly string[]): string[] => {
  const known = new Set(files)
  const read = (text: string): string[] => {
    const found = new Set<string>()
    for (const word of [text, ...text.split(/[\s'"`(),;=<>|&]+/)]) {
      const path = (word.startsWith(`${root}/`) ? word.slice(root.length + 1) : word).replace(/^(\.\/)+/, '')
      if (known.has(path)) found.add(path)
      else if (path !== '' && !path.startsWith('/')) {
        // The command may have moved to another folder first.
        const fits = files.filter(file => file.endsWith(`/${path}`))
        if (fits.length === 1) found.add(fits[0]!)
      }
    }

    return [...found]
  }
  const refusals = refusalsIn(output)
  const named = new Set(refusals.flatMap(read))
  if (named.size === 0 && refusals.some(one => /^\w+\(\)$/.test(one))) return read(command)

  return [...named]
}

/** Programs that change the files they are given. */
const WRITERS = '(?:tee|mv|cp|rm|touch|truncate|ln|install|rsync|patch|(?:sed|perl)\\s[^\\n]*-\\w*i)'

/** Those of the files that the command itself writes to: behind `>`, or given to a program that changes files. */
export const writtenIn = (command: string, files: readonly string[]): string[] =>
  files.filter(file => {
    const name = `(?:[^\\s'"<>|;&]*/)?${file.slice(file.lastIndexOf('/') + 1).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?=['"\\s;|&)]|$)`

    return new RegExp(`(?:>[|&]?\\s*['"]?|\\b${WRITERS}\\b[^\\n]*[\\s'"])${name}`).test(command)
  })
