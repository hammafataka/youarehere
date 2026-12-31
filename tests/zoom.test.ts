import { describe, expect, test, type Engine } from 'claude-code/testing'
import type { On } from 'claude-code'

import type { SavedMap } from '../types'

const ROOT = '/w/repo'
const FILES: Record<string, string> = {
  'pay.ts': 'export function charge() {\n  one()\n  two()\n}\n',
  'shop.ts': 'export function shop() {\n  charge()\n}\n',
}

const world = (on: On) => {
  const w = { store: new Map<string, unknown>(), files: { ...FILES }, said: [] as string[], told: [] as string[], toasts: [] as string[], focused: [] as string[] }
  const rel = (path: string) => path.replace(`${ROOT}/`, '')
  let now = 0
  on('clock.now', () => ({ value: ++now }))
  on('store.get', (_, e) => ({ value: w.store.get(e.key), version: w.store.has(e.key) ? 1 : 0 }))
  on('store.set', (_, e) => { w.store.set(e.key, e.value); return { value: { isSet: true, version: 1 }, version: 1 } as never })
  on('session.root', () => ({ value: ROOT }))
  on('ui.status', () => ({ value: undefined }))
  on('ui.log', () => ({ value: undefined }))
  on('ui.toast', (_, e) => { w.toasts.push(e.text); return { value: undefined } })
  on('ui.open', () => ({ value: { isPlaced: true } }) as never)
  on('ui.focus', { plugin: '*' } as never, (_: unknown, e: unknown) => { w.focused.push((e as { element?: string }).element ?? ''); return {} as never })
  on('prompt.submit', (_, e) => { w.said.push(e.text); return { text: e.text } as never })
  // What Claude is told beside the words the person sees.
  on('session.append', (_, e, next) => {
    const { type, content } = e.message as unknown as { type: string; content: { text: string }[] }
    if (type === 'user') w.told.push(content[0]!.text)

    return next(e)
  })
  on('fs.exists', (_, e) => ({ value: rel(e.path) in w.files }))
  on('fs.read', (_, e) => ({ value: w.files[rel(e.path)] ?? '' }))
  on('fs.stat', (_, e) => {
    const isFile = rel(e.path) in w.files
    if (!isFile && /\.\w+$/.test(e.path)) throw new Error('ENOENT')

    return { value: { kind: isFile ? 'file' : 'dir', size: 1, mtimeMs: 1, isLink: false, realPath: e.path } }
  })
  on('process.run', () => ({ value: { exitCode: 1, stdout: '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }))

  return w
}

const draw = ($: Engine, title: string, ids: string[], more: Record<string, unknown> = {}) =>
  $.tool.call({
    tool: 'mcp__youarehere__draw_map', title, arrows: [], ...more,
    boxes: ids.map(id => ({ id, label: id.toUpperCase(), ref: { path: id === 'shop' ? 'shop.ts' : 'pay.ts', symbol: id === 'shop' ? 'shop' : 'charge' } })),
  })
const mount = ($: Engine) => {
  const props = { title: 'You Are Here', isFocused: true, bodyColumns: 90, placement: 'dock', scroll: { offset: 0, bodyRows: 40 }, view: {} }

  return $.ui.mount({ plugin: 'youarehere', component: 'Pane', requestId: 'youarehere', surface: 'terminal', props } as never)
}
type Ui = Awaited<ReturnType<typeof mount>>
const textOf = async (ui: Ui) => (await ui.findAll({ type: 'Text' })).map(one => one.text).join('\n')
const insideOf = (words: string) => /inside "([^"]+)"/.exec(words)![1]!

describe('zoom', () => {
  test('three levels down, back up, and in again without asking Claude', async ($, on) => {
    const w = world(on)
    await draw($, 'Shop', ['shop', 'pay'])
    const ui = await mount($)
    await ui.press({ key: 'box:pay' })
    await ui.press({ key: 'zoom' })
    expect(w.said.length).toBe(1)
    expect(w.said[0]).toBe('Go inside "PAY"')
    expect(w.told[0]).toMatch(/"PAY" \(pay\.ts\)/)
    expect(await textOf(ui)).toMatch(/Shop > PAY[^]*Claude is working on: PAY/)
    await draw($, 'How paying works', ['card', 'pay'], { inside: insideOf(w.told[0]!) })
    expect(await textOf(ui)).toMatch(/map: Shop > PAY\n[^]*CARD/)

    await ui.press({ key: 'box:card' })
    await ui.press({ key: 'zoom' })
    await draw($, 'Card', ['step'], { inside: insideOf(w.told[1]!) })
    expect(await textOf(ui)).toMatch(/map: Shop > PAY > CARD\n[^]*STEP/)

    await ui.press({ key: 'back' })
    expect(await textOf(ui)).toMatch(/map: Shop > PAY\n/)
    expect(w.focused.at(-1)).toBe('box:card')
    await ui.press({ key: 'back' })
    expect(await textOf(ui)).toMatch(/map: Shop\n[^]*SHOP/)
    expect((await ui.findAll({ key: 'back' })).length).toBe(0)

    await ui.press({ key: 'box:pay' })
    await ui.press({ key: 'zoom' })
    expect(await textOf(ui)).toMatch(/map: Shop > PAY\n[^]*CARD/)
    await ui.press({ key: 'box:card' })
    await ui.press({ key: 'zoom' })
    expect(await textOf(ui)).toMatch(/map: Shop > PAY > CARD\n/)
    expect(w.said.length).toBe(2)
    await ui.unmount()
  })
  test('a part that comes after the person went back up does not take the place of what they see', async ($, on) => {
    const w = world(on)
    await draw($, 'Shop', ['shop', 'pay'])
    const ui = await mount($)
    await ui.press({ key: 'box:pay' })
    await ui.press({ key: 'zoom' })
    await ui.press({ key: 'back' })
    expect(await textOf(ui)).toMatch(/map: Shop\n[^]*SHOP/)
    // It shares the id `pay` with the map on screen, which would else make it a new version of that map.
    const drawn = await draw($, 'Paying', ['card', 'pay'], { inside: insideOf(w.told[0]!) })
    expect(String(drawn.result)).toMatch(/Drawn: 2 boxes/)
    expect(await textOf(ui)).toMatch(/map: Shop\n[^]*SHOP/)
    expect(w.toasts.at(-1)).toMatch(/PAY is ready/)
    const maps = w.store.get('maps') as SavedMap[]
    expect(maps.map(one => [one.map.title, one.parent?.box])).toEqual([['Paying', 'pay'], ['Shop', undefined]])
    await ui.press({ key: 'box:pay' })
    await ui.press({ key: 'zoom' })
    expect(await textOf(ui)).toMatch(/map: Shop > PAY\n[^]*CARD/)
    expect(w.said.length).toBe(1)
    await ui.unmount()
  })
  test('a part drawn again stays a part, and says when it is out of date', async ($, on) => {
    const w = world(on)
    await draw($, 'Shop', ['shop', 'pay'])
    const ui = await mount($)
    await ui.press({ key: 'box:pay' })
    await ui.press({ key: 'zoom' })
    await draw($, 'Paying', ['card'], { inside: insideOf(w.told[0]!) })
    await draw($, 'Paying again', ['card'])
    const maps = w.store.get('maps') as SavedMap[]
    expect(maps.map(one => [one.map.title, one.parent?.box])).toEqual([['Paying again', 'pay'], ['Shop', undefined]])
    await ui.press({ key: 'back' })
    w.files['pay.ts'] = FILES['pay.ts']!.replace('two', 'three')
    await ui.press({ key: 'box:pay' })
    await ui.press({ key: 'zoom' })
    expect(await textOf(ui)).toMatch(/map: Shop > PAY\n1 box out of date/)
    await ui.unmount()
  })
  test('a made-up place to be inside of is an ordinary map', async ($, on) => {
    const w = world(on)
    await draw($, 'Shop', ['shop'], { inside: 'map-99:nowhere' })
    expect((w.store.get('maps') as SavedMap[])[0]!.parent).toBe(undefined)
  })
})
