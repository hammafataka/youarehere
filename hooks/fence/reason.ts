import type { EngineInterface } from 'claude-code'

import { cut } from '../map/width'

/** Longer than this and the person waits for words instead of deciding. */
const PATIENCE_MS = 15_000
const LONGEST = 240

/** Claude's answer as one plain sentence or two; `undefined` when it says nothing. */
export const tidy = (text: string): string | undefined => {
  const line = text.replace(/[\p{Cc}\p{Cf}\s]+/gu, ' ').replace(/^["'`]+|["'`]+$/g, '').trim()

  return line === '' ? undefined : cut(line, LONGEST)
}

/**
 * Asks Claude, beside its work, why it wants files outside the plan. One call
 * that runs no tool and reads the conversation from the cache. The question to
 * the person never depends on it: any failure is just no reason.
 */
export async function reasonFor(
  $: EngineInterface, agentId: string | undefined, files: string, plan: string, doing: string,
): Promise<string | undefined> {
  try {
    const reply = await $.model.complete({
      from: agentId === undefined ? {} : { agentId },
      timeoutMs: PATIENCE_MS,
      prompt:
        `You Are Here stopped to ask the person about ${files}, which is outside the approved plan "${plan}". ${doing}\n\n` +
        'Tell the person why the task needs this file, in one sentence of at most 25 plain words. ' +
        'Say what goes wrong without it, or say plainly that the task does not need it. ' +
        'Do not argue for a yes. You have no tools here: answer straight away with that sentence and nothing else.',
    })
    if (reply.isAnswered) return tidy(reply.text)
    $.ui.log(`no reason from Claude: ${reply.reason}`, { to: 'debug' })
  } catch (error) {
    $.ui.log(`no reason from Claude: ${String(error)}`, { to: 'debug' })
  }

  return undefined
}

export const saidWhy = (why: string | undefined): string => (why === undefined ? 'Claude gave no reason.' : `Claude's reason: ${why}`)
