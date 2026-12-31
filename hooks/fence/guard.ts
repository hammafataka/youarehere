import type { EngineInterface, ToolCallInput, ToolCallResult } from 'claude-code'

import type { FenceRecord } from '../../types'
import { recordOf, withFiles } from '../plan/approve'
import { git, readRecord, updateRecord } from '../plan/store'
import { folded, isAbsolute, isInPlan, isPlaceable, keyOf, planFiles, slashed, within } from './paths'
import { takeGuarded } from './block'
import { refusedFiles, wasRefused, writtenIn } from './profile'
import { reasonFor, saidWhy } from './reason'
import { ABSENT, changedPaths, parseRaw, parseStatus, staysBehind, type Moved, type Snapshot } from './shell'

export const FILE_TOOLS = ['Edit', 'Write', 'NotebookEdit']
/** Built-in tools that only look, or whose inner calls are judged one by one. */
export const LOOKING = [
  'Read', 'Glob', 'Grep', 'LS', 'LSP', 'ToolSearch', 'AskUserQuestion', 'Agent', 'TodoWrite', 'TaskOutput', 'WebSearch',
  'WebFetch',
]

export const ADD = 'Add this to the plan'
export const KEEP_OUT = 'Keep it out'
export const SHOW = 'Show me the code first'
export const ALLOW = 'Allow this file'
export const ADD_ALL = 'Add to the plan'
export const KEEP = 'Keep the change'
export const PUT_BACK = 'Put it back'

/** What the rest of the mod does when the fence learns something. */
export type Notes = {
  /** The approved plan changed because the person said so. */
  changed: (record: FenceRecord) => Promise<void>
  /** Files outside the plan that changed and that nobody accepted. */
  unsettled: (paths: string[]) => Promise<void>
  settled: (paths: string[]) => Promise<void>
  /** Files of the plan that a command changed. */
  wrote: (paths: string[]) => Promise<void>
}

type Place = { path: string; rel?: string }

/** Asks the person. No answer, for any reason, is `undefined`. */
export async function ask($: EngineInterface, question: string, options: string[]): Promise<string | undefined> {
  try {
    return await $.ui.ask(question, { options, header: 'You Are Here' })
  } catch {
    return undefined
  }
}

const isCaseBlindAt = new Map<string, boolean>()

/** Whether `A` and `a` are one file here, asked of the folder itself. */
export async function isCaseBlind($: EngineInterface, root: string): Promise<boolean> {
  const known = isCaseBlindAt.get(root)
  if (known !== undefined) return known
  const cut = root.lastIndexOf('/') + 1
  const name = root.slice(cut)
  const other = name === name.toUpperCase() ? name.toLowerCase() : name.toUpperCase()
  const found = other !== name && (await $.fs.exists(root.slice(0, cut) + other))
  isCaseBlindAt.set(root, found)

  return found
}

async function real($: EngineInterface, path: string): Promise<string | 'missing' | undefined> {
  try {
    const stat = await $.fs.stat(path, { resolve: true })

    // A link that leads nowhere, or a look the rules refused, has no place.
    return stat.realPath === undefined ? undefined : slashed(stat.realPath)
  } catch (error) {
    return / failed: ENOENT$/.test(error instanceof Error ? error.message : '') ? 'missing' : undefined
  }
}

/**
 * Where an edit would land, every link followed. `undefined` when that cannot
 * be told, and then the edit is refused.
 */
export async function placeOf($: EngineInterface, root: string, given: string): Promise<Place | undefined> {
  if (!isPlaceable(given)) return undefined
  const spelled = slashed(given)
  const full = isAbsolute(spelled) ? spelled : `${slashed(await $.session.cwd())}/${spelled}`
  let folder = folded(full)
  if (spelled.split('/').includes('..')) {
    // Through a link, `..` is not where its spelling says.
    const [raw, plain] = [await real($, full), await real($, folder)]
    if (raw !== plain) return undefined
  }
  const rest: string[] = []
  for (;;) {
    const at = await real($, folder === '' ? '/' : folder)
    if (at === undefined) return undefined
    if (at !== 'missing') {
      const path = [at.replace(/\/$/, ''), ...rest].join('/')
      const rel = within(root, path, await isCaseBlind($, root))

      return { path, ...(rel === undefined ? {} : { rel }) }
    }
    const cut = folder.lastIndexOf('/')
    if (cut < 0) return undefined
    rest.unshift(folder.slice(cut + 1))
    folder = folder.slice(0, cut)
  }
}

export const list = (paths: readonly string[], most = 6): string =>
  paths.slice(0, most).join(', ') + (paths.length > most ? ` and ${paths.length - most} more` : '')

const EMPTY = Symbol('no commits yet')

async function headOf($: EngineInterface, root: string): Promise<string | typeof EMPTY> {
  const { exitCode, stdout } = await git($, root, ['rev-parse', '-q', '--verify', 'HEAD^{commit}'])

  return exitCode === 0 ? stdout.trim() : EMPTY
}

async function idsOf($: EngineInterface, root: string, paths: string[]): Promise<Map<string, string>> {
  const ids = new Map<string, string>()
  const plain = paths.filter(path => !/[\n"\\]/.test(path))
  if (plain.length > 0) {
    const all = await git($, root, ['hash-object', '--stdin-paths'], `${plain.join('\n')}\n`)
    const lines = all.stdout.split('\n').filter(line => line !== '')
    if (all.exitCode === 0 && lines.length === plain.length) plain.forEach((path, i) => ids.set(path, lines[i]!))
  }
  // Those git could not take together: odd names, submodules, files just gone.
  for (const path of paths.filter(one => !ids.has(one))) {
    const one = await git($, root, ['hash-object', '--', path])
    ids.set(path, one.exitCode === 0 ? one.stdout.trim() : (await $.fs.exists(`${root}/${path}`)) ? 'folder' : ABSENT)
  }

  return ids
}

/** What git says now. Throws when git cannot say, and the caller refuses. */
export async function takeSnapshot($: EngineInterface, root: string): Promise<Snapshot> {
  const head = await headOf($, root)
  const status = await git($, root, ['status', '--porcelain', '-z', '--untracked-files=all', '--no-renames'])
  if (status.exitCode !== 0 || status.isStdoutTruncated) throw new Error('git status failed')
  const entries = parseStatus(status.stdout)
  const dirty = await idsOf($, root, entries.filter(e => !e.isGone && !e.isFolder).map(e => e.path))
  for (const entry of entries) {
    if (entry.isGone) dirty.set(entry.path, ABSENT)
    else if (entry.isFolder) dirty.set(entry.path, 'folder')
  }
  if (head !== EMPTY) return { head, dirty }
  const tree = await git($, root, ['hash-object', '-t', 'tree', '--stdin'], '')

  return { head: tree.stdout.trim(), dirty }
}

async function movedBetween($: EngineInterface, root: string, before: Snapshot, after: Snapshot): Promise<Moved> {
  if (before.head === after.head) return new Map()
  const raw = await git($, root, ['diff', '--raw', '-z', '--no-abbrev', '--no-renames', '--no-ext-diff', before.head, after.head])
  if (raw.exitCode !== 0 || raw.isStdoutTruncated) throw new Error('git diff failed')

  return parseRaw(raw.stdout)
}

const hasGitAt = new Map<string, boolean>()

export async function hasGit($: EngineInterface, root: string): Promise<boolean> {
  if (hasGitAt.get(root)) return true
  const inside = await git($, root, ['rev-parse', '--is-inside-work-tree']).catch(() => undefined)
  const found = inside?.exitCode === 0 && inside.stdout.trim() === 'true'
  hasGitAt.set(root, found)

  return found
}

/** Content the fence has already asked about, so two checks ask once. */
const claimed = new Map<string, string>()
/** Set while a command may still be writing after its call returned. */
let loose: { root: string; last: Snapshot } | undefined
/** Commands under way: one that never reported back is checked at turn's end. */
const running = new Map<string, { root: string; before: Snapshot }>()

/** The files put back, and those that could not be. */
async function putBack(
  $: EngineInterface, root: string, before: Snapshot, after: Snapshot, paths: string[],
): Promise<{ done: string[]; left: string[] }> {
  const done: string[] = []
  const left: string[] = []
  const now = await takeSnapshot($, root)
  for (const path of paths) {
    const isSame = now.dirty.get(path) === after.dirty.get(path) && now.head === after.head
    // Work that was not committed before the command is never written over.
    if (before.dirty.has(path) || !isSame || after.dirty.get(path) === 'folder') {
      left.push(path)
      continue
    }
    const was = await git($, root, ['cat-file', '-e', `${before.head}:${path}`])
    if (was.exitCode === 0) {
      const areas = before.head === after.head ? ['--staged', '--worktree'] : ['--worktree']
      const back = await git($, root, ['restore', `--source=${before.head}`, ...areas, '--', path])
      ;(back.exitCode === 0 ? done : left).push(path)
      continue
    }
    try {
      await $.fs.remove(`${root}/${path}`)
      if (before.head === after.head) await git($, root, ['rm', '-q', '--cached', '--ignore-unmatch', '--', path])
      done.push(path)
    } catch {
      left.push(path)
    }
  }

  return { done, left }
}

export type Verdict = { isSettled: boolean; note?: string }

/** Compares two moments and settles every change outside the plan. */
async function settle(
  $: EngineInterface, root: string, before: Snapshot, after: Snapshot, notes: Notes, what: string,
  why?: (files: string, plan: string) => Promise<string | undefined>,
): Promise<Verdict> {
  const moved = await movedBetween($, root, before, after)
  const blind = await isCaseBlind($, root)
  const record = await readRecord($, root)
  if (!record?.isOn) return { isSettled: true }
  const idOf = (path: string) => after.dirty.get(path) ?? moved.get(path)?.after ?? 'clean'
  const all = changedPaths(before, after, moved)
  const planned = all.filter(path => isInPlan(record.plan, path, blind))
  if (planned.length > 0) await notes.wrote(planned)
  const outside = all.filter(path => !isInPlan(record.plan, path, blind) && claimed.get(path) !== idOf(path))
  if (outside.length === 0) return { isSettled: true }
  // Claimed before the first wait, so a call beside this one does not ask too.
  for (const path of outside) claimed.set(path, idOf(path))
  const canGoBack = outside.filter(path => !before.dirty.has(path))
  const stuck = outside.length - canGoBack.length
  const reason = why === undefined ? '' : `\n\n${saidWhy(await why(list(outside), record.plan.name))}\n\n`
  const answer = await ask(
    $,
    `${what} changed ${outside.length === 1 ? 'a file' : `${outside.length} files`} outside the plan "${record.plan.name}": ` +
      `${list(outside)}. ${reason}` +
      (canGoBack.length > 0 ? '"Put it back" returns to the commit from before the command and deletes files that are new. A new commit stays in the history. ' : '') +
      (stuck > 0 ? `${stuck} had uncommitted work before, so You Are Here cannot put ${stuck === 1 ? 'it' : 'them'} back. ` : '') +
      'What should happen?',
    [ADD_ALL, KEEP, ...(canGoBack.length > 0 ? [PUT_BACK] : [])],
  )
  if (answer === ADD_ALL) {
    await notes.changed(await addFiles($, root, outside))
    await notes.wrote(outside)

    return { isSettled: true, note: `You Are Here: the person added ${list(outside)} to the plan.` }
  }
  if (answer === KEEP) {
    await notes.settled(outside)

    return {
      isSettled: true,
      note: `You Are Here: the person kept this change of ${list(outside)}, but the plan stays as it is. Do not change ${outside.length === 1 ? 'it' : 'them'} again.`,
    }
  }
  if (answer === PUT_BACK) {
    const { done, left } = await putBack($, root, before, after, canGoBack)
    for (const path of done) claimed.delete(path)
    const rest = [...left, ...outside.filter(path => !canGoBack.includes(path))]
    if (rest.length > 0) await notes.unsettled(rest)

    return {
      isSettled: false,
      note:
        `Outside the approved plan. The person had ${list(done) || 'nothing'} put back.` +
        (rest.length > 0 ? ` These could not be put back: ${list(rest)}.` : '') +
        STANDS +
        ' Find another way inside the plan.',
    }
  }
  await notes.unsettled(outside)

  return {
    isSettled: false,
    note:
      `This changed ${list(outside)}, outside the approved plan, and the person has not accepted it. ` +
      'Nothing was put back. Stop, do not build on it, and ask them.' +
      (answer === undefined ? '' : ` They said: ${answer}`),
  }
}

/** Adds files to the approved plan: the person's yes is the new approval. */
async function addFiles($: EngineInterface, root: string, files: string[]): Promise<FenceRecord> {
  const at = new Date(await $.clock.now()).toISOString()

  return updateRecord($, root, old => {
    if (!old) throw new Error('there is no approved plan')

    return recordOf(withFiles(old.plan, files, at), old.extras)
  })
}

/** What an edit would do, short enough to read in a question. */
export const preview = (e: Record<string, unknown>): string => {
  const rows = (value: unknown, mark: string) =>
    typeof value === 'string' && value !== '' ? value.split('\n').map(line => `${mark} ${line}`) : []
  const all = [...rows(e.old_string, '-'), ...rows(e.new_string ?? e.content ?? e.new_source, '+')]

  return all.slice(0, 24).join('\n') + (all.length > 24 ? `\n(${all.length - 24} more lines)` : '')
}

/** Lifting the fence is about the next task. Claude has taken it as a yes to what was refused before. */
const STANDS = ' This holds also when the fence is off: do not make this change later unless the person asks for it.'

const refusal = (record: FenceRecord, path: string, answer: string | undefined): string =>
  `You Are Here stopped this: ${path} is outside the approved plan "${record.plan.name}"` +
  (answer === KEEP_OUT
    ? ', and the person chose to keep it out.'
    : answer === undefined
      ? ', and nobody said yes.'
      : `. The person said: ${answer}`) +
  (answer === KEEP_OUT || answer === undefined ? STANDS : '') +
  ` Find another way that changes only: ${list(planFiles(record.plan), 20)}.` +
  ' If the plan itself is wrong, say so and offer a new one.'

const commandOf = (e: ToolCallInput): string => {
  const { command } = e as unknown as { command?: unknown }

  return typeof command === 'string' ? `. The command was: ${command.slice(0, 1500)}` : ''
}

type Next = (e: ToolCallInput) => Promise<ToolCallResult>

/** The result with words for Claude beside it, also where the call was refused. */
export const withNote = (ran: ToolCallResult, note: string | undefined): ToolCallResult =>
  note === undefined
    ? ran
    : ran.deny === undefined
      ? { ...ran, context: [...(ran.context ?? []), note] }
      : { ...ran, deny: `${note}\n${ran.deny}` }

const targetOf = (e: ToolCallInput): string => {
  const { file_path, notebook_path } = e as unknown as { file_path?: unknown; notebook_path?: unknown }
  const path = file_path ?? notebook_path

  return typeof path === 'string' ? path : ''
}

/** Edit, Write and NotebookEdit: judged by where the file really is. */
export async function guardFile(
  $: EngineInterface, e: ToolCallInput, next: Next, root: string, notes: Notes,
): Promise<ToolCallResult> {
  const record = await readRecord($, root)
  if (!record?.isOn) return next(e)
  const given = targetOf(e)
  const place = await placeOf($, root, given)
  if (!place) return { deny: `You Are Here cannot tell where "${given}" leads, so this edit was refused. Use the file's full, plain path.` }
  const { path, rel } = place
  const blind = await isCaseBlind($, root)
  if (rel !== undefined && isInPlan(record.plan, rel, blind)) return next(e)
  if (record.extras.some(one => keyOf(one, blind) === keyOf(path, blind))) return next(e)

  const name = rel ?? path
  const yes = rel === undefined ? ALLOW : ADD
  const question = `Claude wants to change ${name}, which is outside ${rel === undefined ? 'this repo' : `the plan "${record.plan.name}"`}.`
  const change = preview(e as unknown as Record<string, unknown>)
  const why = saidWhy(await reasonFor($, e.agentId, name, record.plan.name, `You called ${e.tool} on it with this change:\n${change}`))
  let answer = await ask($, `${question}\n\n${why}\n\nWhat should happen?`, [yes, KEEP_OUT, SHOW])
  if (answer === SHOW) answer = await ask($, `${question}\n\n${why}\n\n${change}\n\nWhat should happen?`, [yes, KEEP_OUT])
  if (answer !== yes) return { deny: refusal(record, name, answer) }
  if (rel === undefined) {
    await updateRecord($, root, old => ({ ...(old ?? record), extras: [...(old ?? record).extras, path] }))

    return withNote(await next(e), `You Are Here: the person allowed ${path} until the fence is lifted. It is not part of the plan.`)
  }
  await notes.changed(await addFiles($, root, [rel]))

  return withNote(await next(e), `You Are Here: the person added ${rel} to the plan. It now belongs to this work, as the other files of the plan do.`)
}

/** A command that the block stopped at a file: the person says whether the plan should hold it. */
async function settleRefused(
  $: EngineInterface, e: ToolCallInput, ran: ToolCallResult, root: string, notes: Notes,
): Promise<Verdict> {
  const guarded = takeGuarded(e.tool_use_id)
  const output = ran.text ?? ''
  if (guarded === undefined || ran.isReadOnly) return { isSettled: true }
  if (!wasRefused(output))
    return e.tool === 'Monitor' || staysBehind(e as unknown as { run_in_background?: unknown; command?: unknown })
      ? {
          isSettled: true,
          note:
            'You Are Here: this runs on under the fence as it is now. "Not permitted" in its output means a file outside the approved plan. ' +
            'When the plan changes, stop it and start it again.',
        }
      : { isSettled: true }
  const record = await readRecord($, root)
  if (!record?.isOn) return { isSettled: true }
  const { command } = e as unknown as { command?: unknown }
  const typed = typeof command === 'string' ? command : ''
  const named = refusedFiles(output, typed, root, guarded)
  // Without an error the words may be a test's or a log's, unless the command writes to that very file and went on.
  // Claude can tell; the person is not asked about a guess.
  const files = ran.isError ? named : writtenIn(typed, named)
  if (files.length === 0)
    return {
      isSettled: true,
      note:
        (named.length === 0 ? 'You Are Here: "not permitted" can be the fence.' : `You Are Here: the fence may have stopped a write to ${list(named)}.`) +
        ' While it is on, a command cannot change files outside the approved plan. If the task needs one, change it with Edit, so the person is asked.',
    }
  const [it, them] = files.length === 1 ? ['a file', 'it'] : [`${files.length} files`, 'them']
  const why = await reasonFor($, e.agentId, list(files), record.plan.name, `Your ${e.tool} call was stopped before it could change ${them}${commandOf(e)}.`)
  const yes = files.length === 1 ? ADD : ADD_ALL
  const answer = await ask(
    $,
    `Claude's ${e.tool} call tried to change ${it} outside the plan "${record.plan.name}": ${list(files)}. You Are Here stopped it, so ${files.length === 1 ? 'the file is' : 'the files are'} as before.\n\n${saidWhy(why)}\n\nWhat should happen?`,
    [yes, KEEP_OUT],
  )
  if (answer !== yes) return { isSettled: false, note: refusal(record, list(files), answer) }
  await notes.changed(await addFiles($, root, files))

  return {
    isSettled: true,
    note: `You Are Here: the person added ${list(files)} to the plan. Run the command again if you still need it. Parts of it may already have happened.`,
  }
}

/**
 * Every other tool: what changed on disk is compared before and after.
 * `isWaiting`: a plan may be approved while the call is on its way, and then it is checked as well.
 */
export async function guardShell(
  $: EngineInterface, e: ToolCallInput, next: Next, root: string, notes: Notes, isWaiting = false,
): Promise<ToolCallResult> {
  // With no git there is nothing to compare; `tool.check` has the person asked.
  if (!((await readRecord($, root))?.isOn || isWaiting) || !(await hasGit($, root))) return next(e)
  const before = await takeSnapshot($, root)
  if (loose?.root === root) {
    const { last } = loose
    loose.last = before
    const late = await settle($, root, last, before, notes, 'A command left running, or you,')
    if (!late.isSettled) return { deny: `You Are Here: before this call, a background command wrote. ${late.note}` }
  }
  running.set(e.tool_use_id, { root, before })
  const ran = await next(e)
  if (ran.deny !== undefined) {
    running.delete(e.tool_use_id)

    return ran
  }
  const after = await takeSnapshot($, root)
  if (staysBehind(e as unknown as { run_in_background?: unknown; command?: unknown })) loose = { root, last: after }
  else if (loose?.root === root) loose.last = after
  const verdict = await settle($, root, before, after, notes, `Claude's ${e.tool} call`, (files, plan) =>
    reasonFor($, e.agentId, files, plan, `Your ${e.tool} call already changed it${commandOf(e)}.`))
  const refused = await settleRefused($, e, ran, root, notes)
  running.delete(e.tool_use_id)
  const said = [verdict.note, refused.note].filter(note => note !== undefined)
  if (verdict.isSettled && refused.isSettled) return said.length === 0 ? ran : { ...ran, context: [...(ran.context ?? []), ...said] }

  const output = (ran.text ?? '').slice(0, 4000)

  return { deny: `${said.join(' ').replace(/^(?!You Are Here)/, 'You Are Here: ')}${output === '' ? '' : `\n\nThe call's output:\n${output}`}` }
}

/** At the end of a turn: commands that never reported back, or run on. */
export async function guardTurn($: EngineInterface, notes: Notes): Promise<void> {
  const cut = [...running.values()]
  running.clear()
  for (const { root, before } of cut) await settle($, root, before, await takeSnapshot($, root), notes, 'A stopped command')
  if (loose) {
    const { root, last } = loose
    const now = await takeSnapshot($, root)
    loose = { root, last: now }
    await settle($, root, last, now, notes, 'A command left running, or you,')
  }
}

/** Forgets what was asked: a new approval starts a new fence. */
export const resetGuard = (): void => {
  claimed.clear()
  loose = undefined
}

export { targetOf }
