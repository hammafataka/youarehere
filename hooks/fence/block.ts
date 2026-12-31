import type { EngineInterface } from 'claude-code'

import type { FenceRecord } from '../../types'
import { git } from '../plan/store'
import { isInPlan, planFiles } from './paths'
import { blockProfile, ignoredNames } from './profile'

/** The tools whose commands Claude Code starts through a shell. */
export const SHELLS: ('Bash' | 'Monitor')[] = ['Bash', 'Monitor']
const WRAPPER = '/bin/fenced-shell'
/** They are read again for every command. */
const MOST_IGNORE_FILES = 50

type Rules = { rules: string; guarded: string[] }

/** Rules macOS has already taken, so each set is tried once. */
let tried: { rules: string; works: boolean } | undefined
let running = 0
/** Commands start and end side by side, and each setting of the variables waits for the one before. */
let line: Promise<unknown> = Promise.resolve()
const inLine = <T>(work: () => Promise<T>): Promise<T> => {
  const done = line.then(work)
  line = done.catch(() => undefined)

  return done
}
/** The files guarded during each call under way. */
const guardedIn = new Map<string, string[]>()

const split = (out: string) => out.split('\0').filter(path => path !== '')

/**
 * The rules for the plan as it is now, or why there are none. No block is
 * never a reason to refuse: the check after the command still stands.
 */
export async function rulesFor(
  $: EngineInterface, root: string, record: FenceRecord, isCaseBlind: boolean,
): Promise<Rules | { reason: string }> {
  if (!(await $.fs.exists('/usr/bin/sandbox-exec'))) return { reason: 'blocking needs macOS' }
  const prefix = await $.env.get('CLAUDE_CODE_SHELL_PREFIX')
  if (prefix !== undefined && prefix !== '' && !prefix.endsWith(WRAPPER)) return { reason: 'you set CLAUDE_CODE_SHELL_PREFIX yourself' }
  // One sandbox cannot start inside another.
  const own = (await $.settings.read({ key: 'sandbox' })) as { enabled?: unknown } | undefined
  if (own?.enabled === true) return { reason: "Claude Code's own sandbox is on" }

  const [seen, ignored] = await Promise.all([
    git($, root, ['ls-files', '-z', '-co', '--exclude-standard']),
    git($, root, ['ls-files', '-z', '-oi', '--exclude-standard', '--directory']),
  ])
  if ([seen, ignored].some(one => one.exitCode !== 0 || one.isStdoutTruncated)) return { reason: 'git could not list the files' }
  const files = split(seen.stdout)
  const ignoring = [...files.filter(file => /(^|\/)\.gitignore$/.test(file)).slice(0, MOST_IGNORE_FILES), '.git/info/exclude']
  const named = await Promise.all(ignoring.map(async file => {
    const text = await $.fs.read(`${root}/${file}`).catch(() => '')

    return ignoredNames(text, file.endsWith('/.gitignore') ? file.slice(0, -'/.gitignore'.length) : '')
  }))
  const open = [...split(ignored.stdout), ...named.flatMap(one => one.open)]
  const rules = blockProfile({ root, files, open, names: named.flatMap(one => one.names), planned: planFiles(record.plan), isCaseBlind })
  if (rules === undefined) return { reason: 'the plan is spread over too much of this repo' }
  if (tried?.rules !== rules) {
    const test = await $.process.run([`${$.plugin.root}${WRAPPER}`, 'exit 0'], {
      cwd: root, env: { YOUAREHERE_PROFILE: rules, CLAUDE_PROJECT_DIR: '' }, timeoutMs: 10_000,
    })
    tried = { rules, works: test.exitCode === 0 }
  }
  if (!tried.works) return { reason: 'macOS did not take the rules' }

  return { rules, guarded: files.filter(file => !file.endsWith('/') && !isInPlan(record.plan, file, isCaseBlind)) }
}

/** Takes the variables away, unless they are the person's own. */
export async function dropBlock($: EngineInterface): Promise<void> {
  if ((await $.env.get('CLAUDE_CODE_SHELL_PREFIX'))?.endsWith(WRAPPER)) await $.env.set('CLAUDE_CODE_SHELL_PREFIX', undefined)
  await $.env.set('YOUAREHERE_PROFILE', undefined)
}

/** Runs one allowed command under the rules. The variables stand only while a command is on its way. */
export async function runBlocked<T>(
  $: EngineInterface, id: string | undefined, run: () => Promise<T>, { rules, guarded }: Rules,
): Promise<T> {
  running++
  try {
    const isUp = await inLine(async () => {
      const put = [
        await $.env.set('YOUAREHERE_PROFILE', rules),
        await $.env.set('CLAUDE_CODE_SHELL_PREFIX', `${$.plugin.root}${WRAPPER}`),
      ]

      return put.every(one => one.deny === undefined)
    })
    if (isUp && id !== undefined) guardedIn.set(id, guarded)

    return await run()
  } finally {
    running--
    await inLine(async () => {
      if (running === 0) await dropBlock($)
    })
  }
}

/** The files that were guarded while this call ran; `undefined` when it ran with no block. */
export const takeGuarded = (id: string | undefined): string[] | undefined => {
  if (id === undefined) return undefined
  const files = guardedIn.get(id)
  guardedIn.delete(id)

  return files
}
