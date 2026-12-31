import { describe, expect, test, type Engine } from 'claude-code/testing'
import type { On } from 'claude-code'

import { stepOf, strolled, withStep } from '../hooks/map/board'
import { layoutMap } from '../hooks/map/layout'
import type { SavedMap, View, WayMap } from '../types'

const ROOT = '/w/repo'
const FILE = 'export function route() {}\nexport function login() {}\nexport function sign() {}\nexport function find() {}\n'

const world = (on: On) => {
  const w = { store: new Map<string, unknown>(), said: [] as string[], scrolled: 0 }
  let now = 0
  on('clock.now', () => ({ value: ++now }))
  on('store.get', (_, e) => ({ value: w.store.get(e.key), version: w.store.has(e.key) ? 1 : 0 }))
  on('store.set', (_, e) => { w.store.set(e.key, e.value); return { value: { isSet: true, version: 1 }, version: 1 } as never })
  on('session.root', () => ({ value: ROOT }))
  on('ui.status', () => ({ value: undefined }))
  // Nothing can scroll here, so a try is seen in the log.
  on('ui.log', (_, e) => { if (/did not scroll/.test(JSON.stringify(e))) w.scrolled++; return { value: undefined } as never })
  on('ui.toast', () => ({ value: undefined }))
  on('ui.open', () => ({ value: { isPlaced: true } }) as never)
  on('ui.focus', { plugin: '*' } as never, () => ({}) as never)
  on('prompt.submit', (_, e) => { w.said.push(e.text); return { text: e.text } as never })
  on('turn.complete', () => ({ text: 'done' }) as never)
  on('fs.exists', () => ({ value: true }))
  on('fs.read', () => ({ value: FILE }))
  on('fs.stat', (_, e) => ({ value: { kind: e.path.endsWith('.ts') ? 'file' : 'dir', size: 1, mtimeMs: 1, isLink: false, realPath: e.path } }))
  on('process.run', () => ({ value: { exitCode: 1, stdout: '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }))

  return w
}
const box = (id: string) => ({ id, label: id.toUpperCase(), ref: { path: 'a.ts', symbol: id } })
const step = async ($: Engine, say: string, ids: string[], arrows: { from: string; to: string }[] = []) =>
  $.tool.call({ tool: 'mcp__youarehere__draw_map', title: 'Login', say, boxes: ids.map(box), arrows })
const mount = ($: Engine, bodyColumns = 90, { isFocused = true, surface = 'terminal' } = {}) => {
  const props = { title: 'You Are Here', isFocused, bodyColumns, placement: 'dock', scroll: { offset: 0, bodyRows: 40 }, view: {} }

  return $.ui.mount({ plugin: 'youarehere', component: 'Pane', requestId: 'youarehere', surface, props } as never)
}
type Ui = Awaited<ReturnType<typeof mount>>
const HINT = '\n↑ ↓ walk through'
const textOf = async (ui: Ui) => (await ui.findAll({ type: 'Text' })).map(one => one.text).join('\n').replace(HINT, '')

/** Claude has said all it had to say. */
const finish = ($: Engine, reason = 'answer') => $.turn.complete({ answer: 'done', turnId: 't1', reason } as never)
/** Three steps, all of them there. */
const three = async ($: Engine) => {
  await step($, 'A request comes in.', ['route'])
  await step($, 'The service checks the password.', ['login', 'find'], [{ from: 'route', to: 'login' }, { from: 'login', to: 'find' }])

  await step($, 'It signs a token.', ['sign'], [{ from: 'login', to: 'sign' }])
  await finish($)
}

describe('a board', () => {
  test('grows with every step, and each box says which one it came with', async ($, on) => {
    world(on)
    const ui = await mount($)
    expect(String((await step($, 'A request comes in.', ['route'])).result)).toMatch(/Step 1 is on the board/)
    expect(await textOf(ui)).toMatch(/ROUTE/)
    expect(await textOf(ui)).not.toMatch(/LOGIN/)
    await step($, 'The service checks the password.', ['login'], [{ from: 'route', to: 'login' }])
    // Everybody reads at their own pace: what is new waits below.
    expect(await textOf(ui)).toMatch(/─ ● step 1 ─[^]*─ step 2 ─[^]*● Step 1 of 2, more coming · ROUTE\nA request comes in\./)
    await ui.press({ key: 'box:login' })
    await finish($)
    expect(await textOf(ui)).toMatch(/─ step 1 ─[^]*─ ● step 2 ─[^]*● Step 2 of 2 · LOGIN\nThe service checks the password\./)
    await ui.unmount()
  })
  test('going back and forth, the step stands out, and nothing goes away or moves', async ($, on) => {
    world(on)
    await three($)
    const ui = await mount($)
    // The map alone, without the mark that goes along with the step.
    const drawing = async () => (await textOf(ui)).split(/\n━+/)[0]!.replace(/─ (?:● )?step (\d+) ─*/g, 'step $1')
    const home = await drawing()
    expect(home).toMatch(/ROUTE[^]*LOGIN[^]*FIND[^]*SIGN/)
    // What lies on top of something else does not scroll along with it.
    expect((await ui.findAll({ type: 'Box' })).filter(one => (one.props as { position?: string }).position === 'absolute').length).toBe(0)
    await ui.press({ key: 'box:login' })
    expect(await textOf(ui)).toMatch(/─ ● step 2 ─[^]*─ step 3 ─[^]*● Step 2 of 3 · LOGIN\nThe service checks/)
    await ui.press({ key: 'box:route' })
    expect(await textOf(ui)).toMatch(/● Step 1 of 3 · ROUTE\nA request comes in\./)
    expect(await textOf(ui)).not.toMatch(/● step [23]/)
    expect((await drawing()).replace(/\s/g, '')).toBe(home.replace(/\s/g, ''))
    // More comes in while they look back: they stay where they are, and see it come.
    await step($, 'It is kept.', ['keep'], [{ from: 'sign', to: 'keep' }])
    expect(await textOf(ui)).toMatch(/KEEP[^]*● Step 1 of 4, more coming · ROUTE/)
    await ui.press({ key: 'box:keep' })
    expect(await textOf(ui)).toMatch(/● Step 4 of 4, more coming · KEEP\nIt is kept\./)
    // Also at the last step nobody is pulled along.
    await step($, 'Done.', ['done'], [{ from: 'keep', to: 'done' }])
    expect(await textOf(ui)).toMatch(/DONE[^]*● Step 4 of 5, more coming · KEEP/)
    await ui.unmount()
  })
  test('the step the person looks at is lit, with its own arrows alone, and the rest is dimmed', async ($, on) => {
    world(on)
    await three($)
    const ui = await mount($)
    type Look = { color?: string; dimColor?: boolean }
    // Heads of arrows, and the first row of each box, by how they are drawn.
    const looks = async () => {
      const texts = (await ui.findAll({ type: 'Text' })).map(one => ({ text: one.text, ...(one.props as Look) }))
      const has = (lit: boolean) => texts.filter(one => (lit ? one.color !== undefined : one.dimColor === true))

      return {
        heads: [true, false].map(lit => has(lit).flatMap(one => [...one.text].filter(glyph => glyph === '▼')).length),
        boxes: [true, false].map(lit => has(lit).flatMap(one => /^┌.*step (\d)/.exec(one.text)?.[1] ?? [])),
      }
    }
    // ROUTE to LOGIN and LOGIN to FIND came with step 2, LOGIN to SIGN with step 3.
    await ui.press({ key: 'box:sign' })
    expect(await looks()).toEqual({ heads: [1, 2], boxes: [['3'], ['1', '2', '2']] })
    await ui.press({ key: 'box:login' })
    expect(await looks()).toEqual({ heads: [2, 1], boxes: [['2', '2'], ['1', '3']] })
    await ui.press({ key: 'box:route' })
    expect(await looks()).toEqual({ heads: [0, 3], boxes: [['1'], ['2', '2', '3']] })
    await ui.unmount()
  })
  test('a click on a box goes to its step, and the map does not scroll', async ($, on) => {
    const w = world(on)
    await three($)
    const ui = await mount($)
    await ui.press({ key: 'box:sign' })
    w.scrolled = 0
    await ui.press({ key: 'box:route' })
    expect(await textOf(ui)).toMatch(/─ ● step 1 ─[^]*● Step 1 of 3 · ROUTE\nA request comes in\./)
    await ui.press({ key: 'box:find' })
    // Two boxes of one step: the step stays, the box changes.
    expect(await textOf(ui)).toMatch(/● Step 2 of 3 · FIND\nThe service checks the password\./)
    expect(w.scrolled).toBe(0)
    await ui.press({ key: 'box:sign' })
    expect(w.scrolled).toBe(0)
    await step($, 'It is kept.', ['keep'])
    expect(w.scrolled).toBe(1)
    await ui.unmount()
  })
  test('a step without a box of its own says so, and shows a box it is about', async ($, on) => {
    world(on)
    await three($)
    await step($, 'The answer goes back.', [], [{ from: 'sign', to: 'route' }])
    await finish($)
    const ui = await mount($, 90, { surface: 'desktop' })
    for (let i = 0; i < 3; i++) await ui.press({ key: 'next' })
    expect(await textOf(ui)).toMatch(/● Step 4 of 4\nThe answer goes back\.\nSIGN · /)
    await ui.unmount()
  })
  test('the arrow keys are named where they work, and are buttons where there are none', async ($, on) => {
    world(on)
    await three($)
    const heading = async (isFocused: boolean, surface = 'terminal') => {
      const ui = await mount($, 90, { isFocused, surface })
      const [texts, keys] = [(await ui.findAll({ type: 'Text' })).map(one => one.text), (await ui.findAll({ type: 'Button' })).map(one => one.key)]
      await ui.unmount()

      return { hint: texts.find(text => text.includes('↑ ↓')), who: texts.find(text => /ctrl\+x|esc/.test(text)), walk: keys.filter(key => key === 'next' || key === 'previous') }
    }
    const [mine, chat] = [await heading(true), await heading(false)]
    expect(mine).toEqual({ hint: '↑ ↓ walk through', who: 'esc to type in the chat     ', walk: [] })
    expect(chat).toEqual({ hint: '↑ ↓ walk through', who: 'ctrl+x tab to use these keys', walk: [] })
    // As wide, so the keys do not move with the keyboard.
    expect(mine.who?.length).toBe(chat.who?.length)
    expect(await heading(true, 'desktop')).toEqual({ hint: undefined, who: undefined, walk: ['next'] })
  })
  test('where it does not fit, the list says the steps', async ($, on) => {
    world(on)
    await three($)
    const ui = await mount($, 20)
    const rows = async () => (await ui.findAll({ type: 'Button' })).map(one => one.text).filter(text => /step \d/.test(text))
    expect((await rows()).map(row => /^(?:● )?step \d/.exec(row)?.[0])).toEqual(['● step 1', 'step 2', 'step 2', 'step 3'])
    await ui.press({ key: 'box:login' })
    expect((await rows()).map(row => /^(?:● )?step \d/.exec(row)?.[0])).toEqual(['step 1', '● step 2', '● step 2', 'step 3'])
    await ui.unmount()
  })
  test('is one saved map, and opens again with its steps', async ($, on) => {
    const w = world(on)
    await three($)
    const maps = w.store.get('maps') as SavedMap[]
    expect(maps.map(one => [one.map.boxes.length, one.board?.steps.length])).toEqual([[4, 3]])
    // An ordinary map takes its place on screen, not its steps.
    await $.tool.call({ tool: 'mcp__youarehere__draw_map', title: 'Other', boxes: [{ id: 'x', label: 'X', files: ['a.ts'] }], arrows: [] })
    const ui = await mount($)
    expect(await textOf(ui)).not.toMatch(/Step/)
    await $.command.run({ command: 'map', args: 'open 2' } as never)
    expect(await textOf(ui)).toMatch(/● Step 1 of 3 · ROUTE\nA request comes in\./)
    await ui.press({ key: 'box:sign' })
    expect(await textOf(ui)).toMatch(/● Step 3 of 3 · SIGN\nIt signs a token\./)
    await ui.unmount()
  })
  test('a step that joins a box nobody drew is refused, and the board stays as it was', async ($, on) => {
    world(on)
    await three($)
    const refused = await step($, 'Wrong.', [], [{ from: 'route', to: 'nowhere' }])
    expect(String(refused.deny)).toMatch(/names no box: nowhere/)
    const ui = await mount($)
    expect(await textOf(ui)).toMatch(/Step 1 of 3/)
    await ui.unmount()
  })
})

describe('the arrow keys on a board', () => {
  const one = (id: string) => ({ id, label: id, files: [], status: 'guess' as const })
  const arrow = (from: string, to: string) => ({ from, to, status: 'guess' as const })
  // A: one box. B, C: two boxes. Then a step that only joins C to A. Then D.
  const view: View = {
    map: { version: 1, id: 'm', title: 'T', boxes: ['a', 'b', 'c', 'd'].map(one), arrows: [arrow('a', 'b'), arrow('c', 'a'), arrow('c', 'd')] },
    board: { steps: [{ words: '1', boxes: 1, arrows: 0 }, { words: '2', boxes: 3, arrows: 1 }, { words: '3', boxes: 3, arrows: 2 }, { words: '4', boxes: 4, arrows: 3 }], at: 0 },
  }
  const walk = (from: View, by: 1 | -1) => {
    const stops: string[] = []
    for (let now = from, next = strolled(now, by); next !== now; now = next, next = strolled(now, by)) stops.push(`${stepOf(next.board!) + 1}${next.selected}`)

    return stops
  }
  test('stop at every box in step order, and once at a step that brought none', () => {
    expect(walk(view, 1)).toEqual(['2b', '2c', '3c', '4d'])
  })
  test('go the same way back, and stay the same view at either end', () => {
    const last: View = { ...view, board: { steps: view.board!.steps } }
    expect(walk(last, -1)).toEqual(['3c', '2c', '2b', '1a'])
    expect(strolled(last, 1)).toBe(last)
    expect(strolled(view, -1)).toBe(view)
  })
  test('leave a map without steps alone', () => {
    const plain: View = { map: view.map! }
    expect(strolled(plain, 1)).toBe(plain)
  })
})

describe('putting a step on top', () => {
  const old: WayMap = {
    version: 1, id: 'm', title: 'Login', boxes: [{ id: 'a', label: 'A', files: [], status: 'guess' }, { id: 'b', label: 'B', files: [], status: 'guess' }],
    arrows: [{ from: 'a', to: 'b', status: 'guess' }],
  }
  test('a box sent again keeps its place, and an arrow sent again is not doubled', () => {
    const next = withStep(old, { title: 'Other', boxes: [{ id: 'c', label: 'C' }, { id: 'a', label: 'A new' }], arrows: [{ from: 'a', to: 'b' }, { from: 'b', to: 'c' }] }) as { title: string; boxes: { label: string }[]; arrows: unknown[] }
    expect(next.boxes.map(one => one.label)).toEqual(['A new', 'B', 'C'])
    expect(next.arrows.length).toBe(2)
    expect(next.title).toBe('Login')
  })
})

describe('a board laid out', () => {
  const one = (id: string) => ({ id, label: `Part ${id}`, files: [`src/${id}.ts`], status: 'guess' as const })
  const mapOf = (size: number, edges: [number, number][]): WayMap => ({
    version: 1, id: 'm', title: 'T', boxes: Array.from({ length: size }, (_, i) => one(`n${i}`)),
    arrows: edges.map(([from, to]) => ({ from: `n${from}`, to: `n${to}`, status: 'checked' })),
  })
  test('has its boxes in the order they came, and says whose each arrow is', () => {
    const drawn = layoutMap(mapOf(4, [[1, 2], [2, 0], [2, 3]]), 60, undefined, true)!
    expect(drawn.boxes.map(({ box, y }) => [box.id, y > 0])).toEqual([['n0', false], ['n1', false], ['n2', true], ['n3', true]])
    drawn.lines.forEach((line, y) => [...line].forEach((glyph, x) => {
      if (glyph !== ' ') expect(drawn.owners.get(y * drawn.width + x)?.length ?? 0).toBeGreaterThan(0)
    }))
  })
  test('300 random boards: in order, inside the width, and arrows can be told apart', () => {
    let seed = 11
    const random = (n: number) => (seed = (seed * 48271) % 2147483647) % n
    const wrong: string[] = []
    let isMissing = 0
    for (let i = 0; i < 300; i++) {
      const size = 3 + random(9)
      // Each box is joined to one before it, as Claude draws them, and a few more arrows go anywhere.
      const edges = Array.from({ length: size - 1 }, (_, n): [number, number] => (random(4) === 0 ? [n + 1, random(n + 1)] : [random(n + 1), n + 1]))
      for (let n = random(4); n > 0; n--) edges.push([random(size), random(size)])
      const map = mapOf(size, [...new Map(edges.map(edge => [edge.join(), edge])).values()])
      for (const columns of [60, 88, 120]) {
        const drawn = layoutMap(map, columns, undefined, true)
        if (!drawn) { isMissing++; continue }
        if (drawn.boxes.map(({ box }) => box.id).join() !== map.boxes.map(box => box.id).join()) wrong.push(`${i} order`)
        if (drawn.width > columns) wrong.push(`${i} at ${columns}: ${drawn.width} wide`)
        if (drawn.tangles > 0) wrong.push(`${i} at ${columns}: ${drawn.tangles} tangles`)
      }
    }
    expect([wrong.length, wrong.slice(0, 8), isMissing]).toEqual([0, [], 0])
  })
})
