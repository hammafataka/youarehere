import { describe, expect, test, type Engine } from 'claude-code/testing'
import type { On } from 'claude-code'

import { fitting } from '../hooks/map/keep'
import type { Kept, View } from '../types'

const ROOT = '/w/repo'
const FILES: Record<string, string> = { 'a.ts': 'export function login() {\n  go()\n}\n', 'b.ts': 'export function other() {\n  go()\n}\n' }
type Row = { name?: string; data?: unknown }

/** One process of a session. `rows` is the conversation, which moves on to the next one; the mod's own memory does not. */
const world = (on: On, rows: Row[] = [], store = new Map<string, unknown>()) => {
  const w = { rows, store, opened: [] as { focus?: true }[], said: [] as string[], logs: [] as string[], id: 's1', isRefusing: false }
  const rel = (path: string) => path.replace(`${ROOT}/`, '')
  let now = 0
  on('clock.now', () => ({ value: ++now }))
  on('store.get', (_, e) => ({ value: store.get(e.key), version: store.has(e.key) ? 1 : 0 }))
  on('store.set', (_, e) => { store.set(e.key, e.value); return { value: { isSet: true, version: 1 }, version: 1 } as never })
  on('session.root', () => ({ value: ROOT }))
  on('session.cwd', () => ({ value: ROOT }))
  on('session.id', () => ({ value: w.id }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.append', (_, e, next) => {
    if (w.isRefusing) return { deny: 'planted' } as never
    rows.push(JSON.parse(JSON.stringify(e.message)) as Row)

    return next(e)
  })
  on('session.messages', (_, e) => ({ value: rows.filter(row => row.name === (e as { name?: string }).name).map((row, i) => ({ role: 'user', text: '', toolUses: [], uuid: `u${i}`, ...row })) }) as never)
  on('tool.register', (_, e) => ({ value: { name: `mcp__youarehere__${(e as { name: string }).name}` } }) as never)
  on('command.register', () => ({ value: undefined }) as never)
  on('ui.status', () => ({ value: undefined }))
  on('turn.complete', () => ({ text: 'done' }) as never)
  on('ui.log', (_, e) => { w.logs.push(String((e as { text?: unknown }).text)); return { value: undefined } })
  on('ui.toast', () => ({ value: undefined }))
  on('ui.focus', { plugin: '*' } as never, () => ({}) as never)
  on('ui.open', (_, e) => { w.opened.push(e as { focus?: true }); return { value: { isPlaced: true } } as never })
  on('ui.close', () => ({}) as never)
  on('prompt.submit', (_, e) => { w.said.push(e.text); return { text: e.text } as never })
  on('fs.exists', (_, e) => ({ value: rel(e.path) in FILES }))
  on('fs.read', (_, e) => ({ value: FILES[rel(e.path)] ?? '' }))
  on('fs.stat', (_, e) => {
    const isFile = rel(e.path) in FILES
    if (!isFile && /\.\w+$/.test(e.path)) throw new Error('ENOENT')

    return { value: { kind: isFile ? 'file' : 'dir', size: 1, mtimeMs: 1, isLink: false, realPath: e.path } }
  })
  on('process.run', () => ({ value: { exitCode: 1, stdout: '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }))

  return w
}

const LOGIN = { id: 'login', label: 'Login', ref: { path: 'a.ts', symbol: 'login' } }
const OTHER = { id: 'other', label: 'Other', ref: { path: 'b.ts', symbol: 'other' } }
const draw = ($: Engine, title = 'Sign in', more: Record<string, unknown> = {}) =>
  $.tool.call({ tool: 'mcp__youarehere__draw_map', title, boxes: [LOGIN, OTHER], arrows: [{ from: 'login', to: 'other' }], ...more })
const propose = ($: Engine) =>
  $.tool.call({
    tool: 'mcp__youarehere__propose_plan', name: 'short login', task: 'short login', boxes: [LOGIN], arrows: [],
    changes: [{ box: 'login', kind: 'change', files: ['a.ts'], why: 'shorter' }],
  })
const start = ($: Engine) => $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true } as never)
const mount = ($: Engine) => {
  const props = { title: 'You Are Here', isFocused: true, bodyColumns: 90, placement: 'dock', scroll: { offset: 0, bodyRows: 40 }, view: {} }

  return $.ui.mount({ plugin: 'youarehere', component: 'Pane', requestId: 'youarehere', surface: 'terminal', props } as never)
}
const shows = async ($: Engine) => {
  const ui = await mount($)
  const text = (await ui.findAll({ type: 'Text' })).map(one => one.text).join('\n')
  await ui.unmount()

  return text
}
const kept = (view: View, more: Partial<Kept> = {}): Row => ({ name: 'youarehere.view', data: { version: 1, isOpen: true, view, open: [], touches: [], ...more } })
const MAP = { version: 1 as const, id: 'sign-in', title: 'Sign in', boxes: [{ ...LOGIN, files: ['a.ts'], status: 'checked' as const }], arrows: [] }
const PLAN = { version: 1 as const, name: 'short login', task: 't', map: MAP, changes: [{ box: 'login', kind: 'change' as const, files: ['a.ts'], why: 'shorter' }] }
const last = (rows: Row[]) => rows.at(-1)?.data as Kept

describe('what is kept in the conversation', () => {
  test('a drawn map, as a note with no text, and once for one picture', async ($, on) => {
    const w = world(on)
    await draw($)
    expect(w.rows.length).toBe(1)
    expect(w.rows[0]).toMatchObject({ type: 'system', name: 'youarehere.view', content: [] })
    expect(last(w.rows)).toMatchObject({ isOpen: true, view: { map: { title: 'Sign in' } } })
    await $.command.run({ command: 'map', args: '' } as never)
    expect(w.rows.length).toBe(1)
  })
  test('another conversation gets its own note', async ($, on) => {
    const w = world(on)
    await draw($)
    w.id = 's2'
    await $.command.run({ command: 'map', args: '' } as never)
    expect(w.rows.length).toBe(2)
  })
  test('waiting for the inside of a box is not noted: the next process has the map it was entered from', async ($, on) => {
    const w = world(on)
    await draw($)
    const ui = await mount($)
    await ui.press({ key: 'zoom' })
    await $.turn.complete({ answer: 'done', turnId: 't1' } as never)
    const noted = last(w.rows.filter(row => row.name === 'youarehere.view'))
    expect([noted.view?.map?.title, noted.view?.trail]).toEqual(['Sign in', undefined])
    await ui.unmount()
  })
  test('a note that cannot be kept stops nothing', async ($, on) => {
    const w = world(on)
    w.isRefusing = true
    expect(JSON.stringify(await draw($))).toMatch(/Drawn/)
    expect(w.opened.length).toBe(1)
  })
  test('what only holds for a moment is left out, and a picture that is too large leaves none behind', () => {
    const view: View = { map: MAP, running: 'npx jest', mode: 'say', stale: { login: 'outdated' }, waiting: 'x', selected: 'login' }
    expect(fitting(view, true, [], []).view).toEqual({ map: MAP, selected: 'login' })
    const deep = { map: { ...MAP, title: 'x'.repeat(60_000) }, box: 'login' }
    expect(fitting({ map: MAP, trail: [deep, deep] }, true, [], []).view).toEqual({ map: MAP })
    const huge = fitting({ map: { ...MAP, title: 'x'.repeat(120_000) } }, true, [], [])
    expect([huge.view, huge.isOpen]).toEqual([undefined, false])
  })
})

describe('the next process of the same session', () => {
  test('opens the map again without taking the keyboard', async ($, on) => {
    const w = world(on, [kept({ map: MAP })])
    await start($)
    expect(w.opened.length).toBe(1)
    expect(w.opened[0]!.focus).toBe(undefined)
    expect(await shows($)).toMatch(/map: Sign in/)
    expect(w.rows.length).toBe(1)
  })
  test('leaves a map closed that was closed, and /map still has it', async ($, on) => {
    const w = world(on, [kept({ map: MAP }), kept({ map: MAP }, { isOpen: false })])
    await start($)
    expect(w.opened.length).toBe(0)
    expect(JSON.stringify(await $.command.run({ command: 'map', args: '' } as never))).toMatch(/Map: Sign in/)
  })
  test('a new conversation opens nothing', async ($, on) => {
    const w = world(on)
    await start($)
    expect(w.opened.length).toBe(0)
  })
  test('a draft plan comes back as a draft and can be approved', async ($, on) => {
    const w = world(on, [kept({ map: MAP, plan: { ...PLAN, state: 'draft' } })])
    await start($)
    const ui = await mount($)
    await ui.press({ key: 'approve' })
    await ui.unmount()
    expect(w.store.get(`fence:${ROOT}`)).toMatchObject({ isOn: true, plan: { name: 'short login', state: 'approved' } })
    expect(last(w.rows).view?.plan?.state).toBe('approved')
  })
  test('an approved plan follows what You Are Here keeps itself, never the note', async ($, on) => {
    const plan = { ...PLAN, state: 'approved' as const, approvedAt: '2026-01-01' }
    const wider = { ...plan, changes: [{ ...plan.changes[0]!, files: ['a.ts', 'b.ts'] }] }
    const store = new Map<string, unknown>([[`fence:${ROOT}`, { plan, isOn: true, extras: [] }]])
    world(on, [kept({ map: MAP, plan: wider })], store)
    await start($)
    const text = await shows($)
    expect(text).toMatch(/plan: short login/)
    expect(text).not.toMatch(/b\.ts/)
  })
  test('an approved plan that is no longer the one here is not shown', async ($, on) => {
    const w = world(on, [kept({ map: MAP, plan: { ...PLAN, state: 'approved', approvedAt: '2026-01-01' } })])
    await start($)
    expect(w.opened.length).toBe(0)
  })
  for (const data of [undefined, 'x', { version: 9 }, { version: 1, isOpen: false }, { version: 1, isOpen: true, view: { map: { boxes: 'x' } } }]) {
    test(`a note it cannot use is passed over: ${JSON.stringify(data)}`.replaceAll('"', ''), async ($, on) => {
      const w = world(on, [kept({ map: MAP }), { name: 'youarehere.view', data }])
      await start($)
      expect(w.opened.length).toBe(0)
      expect(await draw($)).toBeTruthy()
    })
  }
  test('a reload in the middle of a session keeps what is on screen', async ($, on) => {
    const w = world(on)
    await draw($)
    await propose($)
    const { length } = w.opened
    await start($)
    expect(w.opened.length).toBe(length)
    expect(await shows($)).toMatch(/plan: short login/)
  })
})
