import type { EngineInterface } from 'claude-code'

import type { Kept, Touch, View } from '../../types'

/** A note on a row holds 100000 characters of JSON. */
const MOST = 95_000

/** The view without what only holds for a moment, small enough for one note. */
export function fitting(view: View, isOpen: boolean, open: string[], touches: Touch[]): Kept {
  const { stale: _s, running: _r, mode: _m, waiting: _w, growing: _g, isIdle: _i, ...lasting } = view
  const { trail: _t, ...alone } = lasting
  const done = touches.filter(touch => touch.kind === 'done')
  for (const one of [lasting, alone]) {
    const kept: Kept = { version: 1, isOpen, view: one, open, touches: done }
    if (JSON.stringify(kept).length <= MOST) return kept
  }

  // An empty note, so that an older picture does not come back in its place.
  return { version: 1, isOpen: false, open: [], touches: [] }
}

/** What the last note says, by conversation: one picture needs one note. */
let said = ''

/**
 * Claude Code goes on with a session in a new process when the person leaves it for the list of sessions,
 * under a new id and without the mod's state. Only the conversation moves along, so the picture is noted there.
 * A note with no text is neither drawn nor sent to Claude.
 */
export async function keepView($: EngineInterface, view: View, isOpen: boolean, open: string[], touches: Touch[]): Promise<void> {
  if (!view.map) return
  try {
    const data = fitting(view, isOpen, open, touches)
    const now = `${await $.session.id()} ${JSON.stringify(data)}`
    if (now === said) return
    const row = await $.session.append({ message: { type: 'system', name: 'youarehere.view', content: [], data } })
    if ('deny' in row) throw new Error(String(row.deny))
    said = now
  } catch (error) {
    $.ui.log(`the map could not be noted in the conversation: ${String(error)}`, { to: 'debug' })
  }
}

/** The last note of this conversation, or nothing where there is none that can be read. */
export async function keptView($: EngineInterface): Promise<Kept | undefined> {
  try {
    const rows = await $.session.messages({ name: 'youarehere.view' })
    const data = 'deny' in rows ? undefined : (rows.at(-1)?.data as Partial<Kept> | undefined)
    if (data?.version !== 1 || !Array.isArray(data.view?.map?.boxes) || !Array.isArray(data.view.map.arrows)) return undefined
    const kept: Kept = { version: 1, isOpen: data.isOpen === true, view: data.view, open: data.open ?? [], touches: data.touches ?? [] }
    said = `${await $.session.id()} ${JSON.stringify(kept)}`

    return kept
  } catch (error) {
    $.ui.log(`the conversation's map could not be read: ${String(error)}`, { to: 'debug' })

    return undefined
  }
}
