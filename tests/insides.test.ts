import { describe, expect, test, type Engine } from 'claude-code/testing'
import type { On } from 'claude-code'

import type { SavedMap } from '../types'

const ROOT = '/w/repo'
const FILE = 'export function route() {}\nexport function login() {}\nexport function sign() {}\n'
const HELPER = 'agent-1'

const world = (on: On, spawned: object = { model: 'm' }) => {
  const w = { store: new Map<string, unknown>(), said: [] as string[], toasts: [] as string[], jobs: [] as { prompt: string; subagentType?: string }[], stopped: [] as string[], isStuck: false }
  let now = 0
  on('clock.now', () => ({ value: ++now }))
  on('clock.after', () => ({ value: undefined }) as never)
  const versions = new Map<string, number>()
  const versionOf = (key: string) => versions.get(key) ?? 0
  on('store.get', (_, e) => ({ value: w.store.get(e.key), version: versionOf(e.key) }) as never)
  // As the real one: a write from an old version is refused.
  on('store.set', (_, e) => {
    const given = (e as { ifVersion?: number }).ifVersion
    const isSet = !w.isStuck && (given === undefined || given === versionOf(e.key))
    if (isSet) {
      w.store.set(e.key, e.value)
      versions.set(e.key, versionOf(e.key) + 1)
    }

    return { value: { isSet, version: versionOf(e.key) }, version: versionOf(e.key) } as never
  })
  on('session.root', () => ({ value: ROOT }))
  on('ui.status', () => ({ value: undefined }))
  on('ui.log', () => ({ value: undefined }) as never)
  on('ui.toast', (_, e) => { w.toasts.push(String((e as { text?: unknown }).text)); return { value: undefined } })
  on('ui.open', () => ({ value: { isPlaced: true } }) as never)
  on('ui.focus', { plugin: '*' } as never, () => ({}) as never)
  on('prompt.submit', (_, e) => { w.said.push(e.text); return { text: e.text } as never })
  on('agent.spawn', (_, e) => { w.jobs.push(e as never); return spawned as never })
  on('agent.list', () => ({ value: [{ id: HELPER, type: 'youarehere:insides', status: 'running', description: '' }, { id: 'other', type: 'Explore', status: 'running', description: '' }] }) as never)
  on('agent.report', (_, e) => ({ text: (e as { text: string }).text }) as never)
  on('tool.call', { tool: 'TaskStop' } as never, (_, e) => { w.stopped.push(String((e as { task_id?: unknown }).task_id)); return { result: 'ok' } as never })
  on('fs.exists', () => ({ value: true }))
  on('fs.read', () => ({ value: FILE }))
  on('fs.stat', (_, e) => ({ value: { kind: e.path.endsWith('.ts') ? 'file' : 'dir', size: 1, mtimeMs: 1, isLink: false, realPath: e.path } }))
  on('process.run', () => ({ value: { exitCode: 1, stdout: '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }))

  return w
}
const box = (id: string) => ({ id, label: id.toUpperCase(), ref: { path: 'a.ts', symbol: id }, files: ['a.ts'] })
const draw = ($: Engine, more: object = {}) =>
  $.tool.call({ tool: 'mcp__youarehere__draw_map', title: 'Login', boxes: [...['route', 'login', 'sign'].map(box), { id: 'far', label: 'FAR' }], arrows: [{ from: 'route', to: 'login' }], ...more } as never)
/** The agent draws the inside of one box. */
const inside = ($: Engine, place: string | undefined, isAgent = true) =>
  draw($, { title: 'Part', boxes: [box('sign')], arrows: [], ...(isAgent ? { agentId: HELPER } : {}), ...(place === undefined ? {} : { inside: place }) })
const mount = ($: Engine) => {
  const props = { title: 'You Are Here', isFocused: true, bodyColumns: 90, placement: 'dock', scroll: { offset: 0, bodyRows: 40 }, view: {} }

  return $.ui.mount({ plugin: 'youarehere', component: 'Pane', requestId: 'youarehere', surface: 'terminal', props } as never)
}
type Ui = Awaited<ReturnType<typeof mount>>
const textOf = async (ui: Ui) => (await ui.findAll({ type: 'Text' })).map(one => one.text).join('\n')
const keyText = async (ui: Ui) => (await ui.findAll({ type: 'Button' })).find(one => one.key === 'prepare')?.text
const marked = async (ui: Ui) => [...(await textOf(ui)).matchAll(/┌─+ ready ─┐[^A-Z]*([A-Z]+)/g)].map(one => one[1])
const mapId = (w: ReturnType<typeof world>) => (w.store.get('maps') as SavedMap[]).find(one => !one.parent)!.id
const ends = ($: Engine, status = 'completed', subagentType = 'youarehere:insides') =>
  $.agent.report({ agentId: HELPER, subagentType, status, text: 'done', provider: { plugin: 'youarehere', tier: 'user' } } as never)

describe('drawing all insides', () => {
  test('starts one agent for the boxes that stand for code, and Claude is not asked', async ($, on) => {
    const w = world(on)
    await draw($)
    const ui = await mount($)
    expect(await keyText(ui)).toBe('draw all insides')
    await ui.press({ key: 'prepare' })
    expect(w.jobs.length).toBe(1)
    expect([...w.jobs[0]!.prompt.matchAll(/inside "[^:]+:(\w+)"/g)].map(one => one[1])).toEqual(['route', 'login', 'sign'])
    expect(w.said).toEqual([])
    expect(await keyText(ui)).toBe('stop drawing insides (0 of 3)')
    await ui.unmount()
  })
  test('marks each box as its inside comes, and leaves what is on screen', async ($, on) => {
    const w = world(on)
    await draw($)
    const ui = await mount($)
    await ui.press({ key: 'prepare' })
    const id = mapId(w)
    expect(String((await inside($, `${id}:login`)).result)).toMatch(/Go on with the next one/)
    expect(await marked(ui)).toEqual(['LOGIN'])
    expect(await textOf(ui)).toMatch(/map: Login/)
    expect(await keyText(ui)).toBe('stop drawing insides (1 of 3)')
    // The same one again is not one more.
    await inside($, `${id}:login`)
    expect(await keyText(ui)).toBe('stop drawing insides (1 of 3)')
    await inside($, `${id}:route`)
    await inside($, `${id}:sign`)
    expect(w.toasts).toEqual([])
    // Claude is not told: the maps are with You Are Here already.
    expect((await ends($) as { consumed?: string }).consumed).toBeDefined()
    expect(w.stopped).toEqual([])
    expect(w.toasts).toEqual(['3 of 3 insides are ready: press z on a box.'])
    expect((await marked(ui)).sort()).toEqual(['LOGIN', 'ROUTE', 'SIGN'])
    // Only the box that is a guess is left, and it has no inside to draw.
    expect(await keyText(ui)).toBe(undefined)
    await ui.unmount()
  })
  test('draws only what is missing', async ($, on) => {
    const w = world(on)
    await draw($)
    const id = mapId(w)
    // Drawn by Claude itself, after z on that box.
    await inside($, `${id}:login`, false)
    const ui = await mount($)
    expect(await marked(ui)).toEqual(['LOGIN'])
    await ui.press({ key: 'prepare' })
    expect([...w.jobs[0]!.prompt.matchAll(/inside "[^:]+:(\w+)"/g)].map(one => one[1])).toEqual(['route', 'sign'])
    await ui.unmount()
  })
  test('the agent cannot put anything else on screen', async ($, on) => {
    const w = world(on)
    await draw($)
    const ui = await mount($)
    await ui.press({ key: 'prepare' })
    expect(String((await inside($, undefined)).deny)).toMatch(/inside has to be/)
    expect(String((await inside($, `${mapId(w)}:nothing`)).deny)).toMatch(/inside has to be/)
    expect(await textOf(ui)).toMatch(/map: Login/)
    await ui.unmount()
  })
  test('pressed again it stops: the agent can do nothing more, and what came stays', async ($, on) => {
    const w = world(on)
    await draw($)
    const id = mapId(w)
    const ui = await mount($)
    await ui.press({ key: 'prepare' })
    await inside($, `${id}:login`)
    await ui.press({ key: 'prepare' })
    expect(w.toasts).toEqual(['1 of 3 insides are ready: press z on a box.'])
    expect(w.stopped).toEqual([HELPER])
    expect(String((await inside($, `${id}:route`)).deny)).toMatch(/The person stopped this/)
    expect(String((await $.tool.call({ tool: 'Read', file_path: `${ROOT}/a.ts`, agentId: HELPER } as never)).deny)).toMatch(/The person stopped this/)
    await ends($, 'stopped')
    expect(w.toasts.length).toBe(1)
    expect(await marked(ui)).toEqual(['LOGIN'])
    expect(await keyText(ui)).toBe('draw all insides')
    await ui.unmount()
  })
  test('going into a box that is on its way waits for it, and asks Claude only if it never comes', async ($, on) => {
    const w = world(on)
    await draw($)
    const id = mapId(w)
    const ui = await mount($)
    await ui.press({ key: 'prepare' })
    await ui.press({ key: 'box:login' })
    await ui.press({ key: 'zoom' })
    expect(await textOf(ui)).toMatch(/Claude is working on: LOGIN/)
    expect(w.said).toEqual([])
    await inside($, `${id}:login`)
    expect(await textOf(ui)).toMatch(/map: Login > LOGIN\n┌─+┐\n│ SIGN/)
    await ui.press({ key: 'back' })
    await ui.press({ key: 'box:sign' })
    await ui.press({ key: 'zoom' })
    await ends($, 'failed')
    for (let i = 0; i < 20 && w.said.length === 0; i++) await textOf(ui)
    expect(w.said.length).toBe(1)
    expect(w.said[0]).toMatch(/Go inside "SIGN"/)
    await ui.unmount()
  })
  test('many insides at once are all kept', async ($, on) => {
    const w = world(on)
    const ids = Array.from({ length: 12 }, (_, i) => `n${i}`)
    await draw($, { boxes: ids.map(id => ({ ...box('route'), id, label: id.toUpperCase() })), arrows: [] })
    const id = mapId(w)
    const ui = await mount($)
    await ui.press({ key: 'prepare' })
    const answers = await Promise.all(ids.map(one => inside($, `${id}:${one}`)))
    // One that lost against the others is sent again, as it is told.
    for (const [i, one] of answers.entries()) if (one.deny !== undefined) await inside($, `${id}:${ids[i]}`)
    await ends($)
    expect(w.toasts).toEqual(['12 of 12 insides are ready: press z on a box.'])
    expect((w.store.get('maps') as SavedMap[]).filter(one => one.parent).length).toBe(12)
    await ui.unmount()
  })
  test('one that could not be saved does not count, and the agent hears of it', async ($, on) => {
    const w = world(on)
    await draw($)
    const id = mapId(w)
    const ui = await mount($)
    await ui.press({ key: 'prepare' })
    w.isStuck = true
    expect(String((await inside($, `${id}:login`)).deny)).toMatch(/could not be saved/)
    expect(await keyText(ui)).toBe('stop drawing insides (0 of 3)')
    await ends($)
    expect(w.toasts).toEqual(['No inside was drawn.'])
    await ui.unmount()
  })
  test('going in at the very moment an inside arrives shows it', async ($, on) => {
    const w = world(on)
    await draw($)
    const id = mapId(w)
    const ui = await mount($)
    await ui.press({ key: 'prepare' })
    await ui.press({ key: 'box:login' })
    await Promise.all([inside($, `${id}:login`), ui.press({ key: 'zoom' })])
    expect(await textOf(ui)).toMatch(/map: Login > LOGIN\n┌/)
    expect(w.said).toEqual([])
    await ui.unmount()
  })
  test('the box the person is at comes first', async ($, on) => {
    const w = world(on)
    await draw($)
    const ui = await mount($)
    await ui.press({ key: 'box:sign' })
    await ui.press({ key: 'prepare' })
    expect([...w.jobs[0]!.prompt.matchAll(/inside "[^:]+:(\w+)"/g)].map(one => one[1])).toEqual(['sign', 'route', 'login'])
    await ui.unmount()
  })
  test('reports of other agents reach Claude', async ($, on) => {
    world(on)
    await draw($)
    expect((await ends($, 'completed', 'Explore') as { text?: string }).text).toBe('done')
  })
  test('an agent that does not start leaves the map as it was', async ($, on) => {
    const w = world(on, { deny: 'no agents here' })
    await draw($)
    const ui = await mount($)
    await ui.press({ key: 'prepare' })
    expect(w.toasts[0]).toMatch(/could not be drawn[^]*no agents here/)
    expect(await keyText(ui)).toBe('draw all insides')
    await ui.unmount()
  })
  test('on another map it says that it is busy, and does not stop', async ($, on) => {
    const w = world(on)
    await draw($)
    const id = mapId(w)
    const ui = await mount($)
    await ui.press({ key: 'prepare' })
    await draw($, { title: 'Other', boxes: [{ ...box('route'), id: 'x' }], arrows: [] })
    await ui.press({ key: 'prepare' })
    expect(w.toasts).toEqual(['The insides of another map are still being drawn.'])
    expect(String((await inside($, `${id}:login`)).result)).toMatch(/Go on/)
    expect(w.jobs.length).toBe(1)
    await ui.unmount()
  })
})
