import type { EngineInterface } from 'claude-code'

import type { FileChange } from '../../types'
import { git } from '../plan/store'
import { parseFiles } from './changes'

export type PullRequest = { number: number; title: string; url: string; base: string; head: string; body: string }
/** What the branch changes, from git, and the pull request it belongs to, if `gh` knows one. */
export type Branch = { base: string; from: string; head: string; files: FileChange[]; loose: number; pull?: PullRequest }

const FIELDS = 'number,title,url,baseRefName,headRefOid,body'

/** Runs `gh` with the account the person uses there. You Are Here never picks another. */
export async function gh($: EngineInterface, root: string, args: readonly string[], stdin?: string) {
  try {
    const ran = await $.process.run(['gh', ...args], {
      cwd: root, env: { GH_PROMPT_DISABLED: '1' }, timeoutMs: 30_000, ...(stdin === undefined ? {} : { stdin }),
    })
    if (ran.exitCode === 0) return { out: ran.stdout }

    return { error: `gh says: ${(ran.stderr || ran.stdout).trim().split('\n').slice(0, 3).join(' ')}` }
  } catch {
    return { error: 'GitHub’s command line tool, gh, could not be started.' }
  }
}

export async function pullRequest($: EngineInterface, root: string, number?: number): Promise<PullRequest | { error: string }> {
  const ran = await gh($, root, ['pr', 'view', ...(number === undefined ? [] : [String(number)]), '--json', FIELDS])
  if (ran.error !== undefined) return { error: ran.error }
  const one = JSON.parse(ran.out) as { number: number; title: string; url: string; baseRefName: string; headRefOid: string; body: string }

  return { number: one.number, title: one.title, url: one.url, base: one.baseRefName, head: one.headRefOid, body: one.body }
}

async function firstCommit($: EngineInterface, root: string, names: readonly string[]): Promise<{ name: string; commit: string } | undefined> {
  for (const name of names) {
    const found = await git($, root, ['rev-parse', '--verify', '--quiet', `${name}^{commit}`])
    if (found.exitCode === 0) return { name, commit: found.stdout.trim() }
  }

  return undefined
}

export async function branchOf($: EngineInterface, root: string): Promise<Branch | { error: string }> {
  const head = await firstCommit($, root, ['HEAD'])
  if (!head) return { error: 'There is no commit here yet to compare.' }
  const pull = await pullRequest($, root)
  const main = await git($, root, ['symbolic-ref', '--quiet', '--short', 'refs/remotes/origin/HEAD'])
  const names = 'error' in pull ? [main.stdout.trim(), 'origin/main', 'origin/master', 'main', 'master'] : [`origin/${pull.base}`, pull.base]
  const base = await firstCommit($, root, names.filter(name => name !== ''))
  if (!base) return { error: 'error' in pull ? 'You Are Here found no main branch to compare with.' : `The branch "${pull.base}" is not here. Run git fetch, then try again.` }
  const from = (await git($, root, ['merge-base', base.commit, head.commit])).stdout.trim()
  const name = base.name.replace(/^origin\//, '')
  if (from === '') return { error: `This branch and ${name} have no common history.` }
  if (from === head.commit) return { error: `This branch has no commits that ${name} does not have.` }
  const between = ['-z', '-M', '--no-ext-diff', from, head.commit]
  const [status, numbers, dirty] = await Promise.all([
    git($, root, ['diff', '--name-status', ...between]),
    git($, root, ['diff', '--numstat', ...between]),
    git($, root, ['status', '--porcelain', '-z']),
  ])
  if (status.exitCode !== 0 || numbers.exitCode !== 0 || status.isStdoutTruncated || numbers.isStdoutTruncated)
    return { error: 'git could not compare the two.' }

  return {
    base: name, from, head: head.commit, files: parseFiles(status.stdout, numbers.stdout),
    loose: dirty.stdout.split('\0').filter(line => line !== '').length, ...('error' in pull ? {} : { pull }),
  }
}

/** A file as it stood in a commit. */
export async function fileAt($: EngineInterface, root: string, commit: string, path: string): Promise<string | undefined> {
  const shown = await git($, root, ['show', `${commit}:${path}`])

  return shown.exitCode === 0 ? shown.stdout : undefined
}

/** Writes a pull request's description through GitHub's API, which leaves all its other fields alone. */
export async function describe($: EngineInterface, root: string, { url }: PullRequest, body: string): Promise<{ error?: string }> {
  const [, host, repo, number] = /^https:\/\/([^/]+)\/([^/]+\/[^/]+)\/pull\/(\d+)/.exec(url) ?? []
  if (number === undefined) return { error: `You Are Here cannot read the address ${url}` }
  const ran = await gh($, root, ['api', '--hostname', host!, '--method', 'PATCH', `repos/${repo}/pulls/${number}`, '--input', '-', '--silent'], JSON.stringify({ body }))

  return ran.error === undefined ? {} : { error: ran.error }
}
