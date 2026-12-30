import type { EngineInterface } from 'claude-code'

import type { CodeRow, Commit, Past, Snippet } from '../../types'
import { git } from '../plan/store'

/** What a project is compared with that began in the period itself. */
const NOTHING = '4b825dc642cb6eb9a060e54bf8d69288fbee4904'
const WORDS: Record<string, string> = { a: '1', an: '1', one: '1', last: '1', two: '2', three: '3', four: '4', six: '6' }

/** "2 weeks", "last month" or "13 december", as git reads dates. */
export const sinceOf = (words: string): string => {
  const text = words.trim().toLowerCase().replace(/^since\s+/, '')
  const [, count, unit] = /^(?:the\s+)?(\w+)\s+(day|week|month|year)s?$/.exec(text) ?? []
  const number = count === undefined ? undefined : (WORDS[count] ?? (/^\d+$/.test(count) ? count : undefined))

  // Git takes a day without a time as that day at the time it is now.
  return number !== undefined ? `${number} ${unit}s ago` : /\d/.test(text) && !/:|\bago$/.test(text) ? `${text} 00:00` : text
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
/** "13 December", with the year where it is another one than now. */
export const dayOf = (iso: string, year: number): string =>
  `${Number(iso.slice(8, 10))} ${MONTHS[Number(iso.slice(5, 7)) - 1]}${iso.startsWith(String(year)) ? '' : ` ${iso.slice(0, 4)}`}`

async function yearOf($: EngineInterface): Promise<number> {
  return new Date(await $.clock.now()).getFullYear()
}

/** The commits a list is about, for git. */
export const rangeOf = ({ base, head }: Past): string => (base === NOTHING ? head : `${base}..${head}`)
export const isWhole = ({ base }: Past): boolean => base === NOTHING

/** The commits of a period, and how many of them bots made. */
export async function commitsOf($: EngineInterface, root: string, past: Past): Promise<{ commits: Commit[]; bots: number } | undefined> {
  const log = await git($, root, ['log', '--no-merges', '--format=%H%x02%cs%x02%an%x02%s', rangeOf(past)])
  if (log.exitCode !== 0) return undefined
  const all = log.stdout.split('\n').filter(line => line !== '').map(line => {
    const [hash = '', at = '', author = '', ...subject] = line.split('\x02')

    return { hash, at, isBot: /\[bot\]$/.test(author), subject: subject.join(' ') }
  })
  const commits = all.filter(one => !one.isBot).map(({ hash, at, subject }) => ({ hash, at, subject }))

  return { commits, bots: all.length - commits.length }
}

/** What stood before a period, and how much was done since. */
export async function pastOf($: EngineInterface, root: string, words: string): Promise<Past | { error: string }> {
  const head = await git($, root, ['rev-parse', '--verify', '--quiet', 'HEAD']).catch(() => undefined)
  if (head?.exitCode !== 0) {
    const inside = await git($, root, ['rev-parse', '--is-inside-work-tree']).catch(() => undefined)

    return { error: `${inside?.exitCode === 0 ? 'There are no commits here yet' : 'This folder is not in git'}, so nothing says what changed. /map tour explains how it works now.` }
  }
  const asked = await git($, root, ['rev-parse', `--since=${sinceOf(words)}`])
  const seconds = Number(/--max-age=(\d+)/.exec(asked.stdout)?.[1])
  // Git reads what it does not understand as now.
  if (!(seconds > 0) || seconds * 1000 > (await $.clock.now()) - 60_000) return { error: `"${words}" is no time in the past. Try /map recap 2 weeks, or /map recap 13 december` }
  const before = await git($, root, ['rev-list', '-1', '--first-parent', `--before=${seconds}`, 'HEAD'])
  const base = before.stdout.trim() || NOTHING
  if (base === NOTHING && (await git($, root, ['rev-parse', '--is-shallow-repository'])).stdout.trim() === 'true')
    return { error: 'This copy of the repo holds only the last part of its history. git fetch --unshallow gets the rest.' }
  const start = new Date(seconds * 1000)
  const day = [start.getFullYear(), start.getMonth() + 1, start.getDate()].map(part => String(part).padStart(2, '0')).join('-')
  const past: Past = { asked: words, since: dayOf(day, await yearOf($)), base, head: head.stdout.trim(), count: 0 }
  const found = await commitsOf($, root, past)
  if (!found) return { error: 'git could not read the history here.' }

  return found.commits.length === 0 ? { error: `Nothing changed since ${past.since}. Try a longer time, such as /map recap 1 month` } : { ...past, count: found.commits.length }
}

/** Rows kept of one place in the code, and rows shown where there is room. */
const KEPT_ROWS = 24
export const MOST_ROWS = 10

const clean = (line: string) => line.replace(/\t/g, '  ').replace(/[\u0000-\u001f\u007f-\u009f]/g, '').slice(0, 300)
const depthOf = (line: string) => /^ */.exec(line)![0].length
/** The same rows without the room they all have on their left. */
const flush = (rows: readonly CodeRow[]): CodeRow[] => {
  const depth = Math.min(...rows.filter(row => row.text.trim() !== '').map(row => depthOf(row.text)), 80)

  return rows.map(row => ({ ...row, text: row.text.slice(depth) }))
}

export const hunksOf = (diff: string): CodeRow[][] => {
  const hunks: CodeRow[][] = []
  let [was, is] = [0, 0]
  for (const line of diff.split('\n')) {
    const head = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line)
    if (head) {
      ;[was, is] = [Number(head[1]), Number(head[2])]
      hunks.push([])
      continue
    }
    const sign = line[0]
    if (hunks.length === 0 || (sign !== ' ' && sign !== '+' && sign !== '-')) continue
    hunks.at(-1)!.push({ sign, was, is, text: clean(line.slice(1)) })
    if (sign !== '+') was++
    if (sign !== '-') is++
  }

  return hunks
}

const isChange = (row: CodeRow) => row.sign !== ' '
const NOTE = /^\s*(\/\/|\/?\*|#\s|<!--|"""|--\s)/

/** The rows that tell most: from just before the first change on, and never only what went. */
export const fitted = (given: readonly CodeRow[], most: number): CodeRow[] => {
  if (!given.some(isChange)) return given.slice(0, most)
  // A comment says what the step says already. The code under it is worth more of the few rows.
  const code = given.findIndex(row => isChange(row) && row.text.trim() !== '' && !NOTE.test(row.text))
  const rows = code > given.findIndex(isChange) && given.slice(0, code).every(row => row.sign !== '-') ? given.slice(code) : given
  const all = rows.slice(Math.max(0, rows.findIndex(isChange) - 1), rows.findLastIndex(isChange) + 2)
  if (all.length <= most) return all
  const added = all.findIndex(row => row.sign === '+')
  if (added < most - 3) return all.slice(0, most)
  const half = Math.floor(most / 2)

  return [...all.slice(0, half), ...all.slice(added, added + most - half)]
}

/** Rows as a diff. Where some were left out between two, the second starts a hunk of its own. */
export const asDiff = (rows: readonly CodeRow[]): string => {
  const hunks: CodeRow[][] = []
  for (const row of rows) {
    const last = hunks.at(-1)?.at(-1)
    if (last && row.was === last.was + (last.sign === '+' ? 0 : 1) && row.is === last.is + (last.sign === '-' ? 0 : 1)) hunks.at(-1)!.push(row)
    else hunks.push([row])
  }

  return hunks
    .flatMap(hunk => [
      `@@ -${hunk[0]!.was},${hunk.filter(row => row.sign !== '+').length} +${hunk[0]!.is},${hunk.filter(row => row.sign !== '-').length} @@`,
      ...hunk.map(row => row.sign + row.text),
    ])
    .join('\n')
}

/** The changed rows of today's lines `from` to `to`, or nothing where none changed. */
export const changeIn = (diff: string, from: number, to: number): Pick<Snippet, 'rows' | 'changed'> & { kind: 'new' | 'changed' } | undefined => {
  const hunks = hunksOf(diff)
    .map(rows => rows.filter(row => row.is >= from && row.is <= to + (row.sign === '-' ? 1 : 0)))
    .filter(rows => rows.some(isChange))
  if (hunks.length === 0) return undefined
  const count = (rows: readonly CodeRow[]) => rows.filter(isChange).length
  const picked = [...hunks].sort((a, b) => count(b) - count(a))[0]!

  return {
    rows: fitted(flush(picked), KEPT_ROWS),
    changed: hunks.reduce((sum, rows) => sum + count(rows), 0),
    kind: hunks.every(rows => rows.every(row => row.sign === '+')) ? 'new' : 'changed',
  }
}

/** Who wrote these lines last, since the period began. */
async function writerOf($: EngineInterface, root: string, path: string, from: number, to: number, past: Past): Promise<string> {
  const blame = await git($, root, ['blame', '--abbrev=40', '-s', ...(isWhole(past) ? [] : [`^${past.base}`]), '-L', `${from},${to}`, '--', path])
  // A line from before the period has a ^ in front, one that is not committed has zeros.
  const hashes = blame.exitCode === 0 ? [...new Set(blame.stdout.split('\n').map(line => /^[0-9a-f]{40}/.exec(line)?.[0]).filter(hash => hash !== undefined))] : []
  if (hashes.some(hash => /^0+$/.test(hash))) return 'not committed yet'
  if (hashes.length === 0) return ''
  const last = await git($, root, ['log', '--no-walk=sorted', '-1', '--format=%cs%x02%s', ...hashes])
  const [at = '', subject = ''] = last.stdout.trim().split('\x02')

  return last.exitCode === 0 && at !== '' ? `${dayOf(at, await yearOf($))}, ${clean(subject)}` : ''
}

async function against($: EngineInterface, root: string, base: string, paths: readonly string[]): Promise<string> {
  return (await git($, root, ['diff', '-M', '--no-ext-diff', '--no-color', '-U3', base, '--', ...paths])).stdout
}

/** What changed in a file since `past`, against what is on disk now. A file that was moved is held against its old place. */
async function diffOf($: EngineInterface, root: string, path: string, { base }: Past): Promise<string> {
  const diff = await against($, root, base, [path])
  if (base === NOTHING || !/^new file mode/m.test(diff)) return diff
  const moved = await git($, root, ['diff', '-M', '--name-status', '--diff-filter=R', '-z', base])
  const names = moved.stdout.split('\0')
  const at = names.findIndex((name, i) => i % 3 === 2 && name === path)

  return at < 0 ? diff : against($, root, base, [names[at - 1]!, path])
}

/** Lines of a file for a step. `isSame`: git keeps the file and says that they did not change. */
export type Found = { code: Snippet; isSame: boolean }

/** The lines a step stands on: what changed in them since `past`, else the code as it is. Claude says where, the text is read here. */
export async function codeFor(
  $: EngineInterface, root: string, source: string, path: string, given: { from: number; to: number }, past?: Past,
): Promise<Found | undefined> {
  const lines = source.replace(/\n$/, '').split('\n')
  const from = Math.max(1, Math.min(given.from, given.to))
  const to = Math.min(lines.length, Math.max(given.from, given.to), from + 60)
  if (from > lines.length) return undefined
  const rowsOf = (sign: ' ' | '+') => flush(lines.slice(from - 1, Math.min(to, from + KEPT_ROWS - 1)).map((text, i) => ({ sign, was: sign === '+' ? 0 : from + i, is: from + i, text: clean(text) })))
  const plain: Snippet = { path, rows: rowsOf(' '), changed: 0, note: '' }
  if (!past) return { code: plain, isSame: false }
  const change = changeIn(await diffOf($, root, path, past), from, to)
  if (change) return { code: { path, ...change, note: await writerOf($, root, path, from, to, past) }, isSame: false }
  if ((await git($, root, ['ls-files', '--', path])).stdout !== '') return { code: { ...plain, note: `not changed since ${past.since}` }, isSame: true }
  // A diff says nothing about a file that git does not keep.
  const isNew = (await git($, root, ['ls-files', '--others', '--exclude-standard', '--', path])).stdout !== ''

  return { code: isNew ? { path, rows: rowsOf('+'), changed: to - from + 1, kind: 'new', note: 'not in git yet' } : { ...plain, note: 'git does not keep this file' }, isSame: false }
}

/** The line a snippet starts at, for its caption and for the editor. */
export const lineOf = ({ rows }: Snippet): number => (rows.find(row => row.sign === '+') ?? rows[0])?.is ?? 1
