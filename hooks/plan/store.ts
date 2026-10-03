import type { EngineInterface } from 'claude-code'

import type { FenceRecord } from '../../types'

const keyFor = (root: string) => `fence:${root}`

/** The approved plan for this folder, kept outside the repo. A failed read throws, and the guard refuses. */
export async function readRecord($: EngineInterface, root: string): Promise<FenceRecord | undefined> {
  return (await $.store.get(keyFor(root))) as FenceRecord | undefined
}

/** Changes the record in one step, so two answers at once both land. */
export async function updateRecord(
  $: EngineInterface,
  root: string,
  change: (old: FenceRecord | undefined) => FenceRecord,
): Promise<FenceRecord> {
  for (let i = 0; i < 20; i++) {
    const held = await $.store.get(keyFor(root), { isVersioned: true })
    const next = change(held.value as FenceRecord | undefined)
    const { isSet } = await $.store.set(keyFor(root), next, { ifVersion: held.version })
    if (isSet) return next
  }
  throw new Error('the approved plan could not be saved')
}

/** Runs git in the repo. Never takes a lock the person's own git may want. */
export async function git($: EngineInterface, root: string, args: readonly string[], stdin?: string) {
  return $.process.run(['git', '--no-optional-locks', '--literal-pathspecs', ...args], {
    cwd: root,
    ...(stdin === undefined ? {} : { stdin }),
    timeoutMs: 60_000,
  })
}
