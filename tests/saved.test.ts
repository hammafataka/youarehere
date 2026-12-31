import { describe, expect, test, type Engine } from 'claude-code/testing'
import type { On } from 'claude-code'

import { blockAt, codeAt, keepMaps, printOf, staleBoxes } from '../hooks/map/saved'
import type { SavedMap, WayMap } from '../types'

const ROOT = '/w/repo'
const CODE = ['import x', '', 'export function login(a) {', '  check(a)', '', '  return 1', '}', '', 'function other() {', '  return 2', '}'].join('\n')

describe('what a box stands on', () => {
  test('the block of a symbol ends where its indentation does', () => {
    expect(blockAt(CODE, 3)).toBe(CODE.split('\n').slice(2, 7).join('\n'))
    expect(blockAt(CODE, 9)).toBe(CODE.split('\n').slice(8).join('\n'))
    expect(blockAt('def a():\n    x\n\ndef b():\n    y', 1)).toBe('def a():\n    x')
    expect(blockAt('const a = 1\nconst b = 2', 1)).toBe('const a = 1')
    // The opening line can run over several.
    expect(blockAt('function a(\n  b,\n  c,\n) {\n  d()\n}\nx', 1)).toBe('function a(\n  b,\n  c,\n) {\n  d()\n}')
  })
  test('a line inside a function stands on the function, and a comment on what it is about', () => {
    const routes = ['/**', ' * @route /login', ' */', "router.post('/login', async (req) => {", '  try {', '    const user = await login(req)', '  } catch (e) {', '    next(e)', '  }', '})', '', "router.get('/user', () => {", '  me()', '})'].join('\n')
    const post = routes.split('\n').slice(3, 10).join('\n')
    expect([2, 4, 6].map(line => codeAt(routes, line))).toEqual([post, post, post])
    // One setting among many is only itself.
    expect(codeAt('export const config = {\n  port: 1,\n  host: 2,\n}', 2)).toBe('  port: 1,')
    expect(codeAt('class A {\n  size = 1\n  run() {\n    go()\n  }\n}', 2)).toBe('  size = 1')
    expect(codeAt('// the last line', 1)).toBe('// the last line')
  })
  test('a print changes with the text and not with the line ends', () => {
    expect(printOf('a\nb')).toBe(printOf('a\r\nb'))
    expect(printOf('a')).not.toBe(printOf('b'))
  })
})

describe('keeping maps', () => {
  const one = (id: string, root = ROOT, size = 1, parent?: string): SavedMap => ({
    id, root, at: 0, prints: {}, map: { version: 1, id, title: 't'.repeat(size), boxes: [], arrows: [] }, ...(parent ? { parent: { map: parent, box: 'b' } } : {}),
  })
  test('the newest comes first and takes the place of its older self', () => {
    expect(keepMaps([one('a'), one('b')], one('b')).map(m => m.id)).toEqual(['b', 'a'])
  })
  test('twelve for each folder, and a part leaves with the map it is a part of', () => {
    let list: SavedMap[] = [one('else', '/w/two')]
    list = keepMaps(list, one('m0'))
    list = keepMaps(list, one('m0-in', ROOT, 1, 'm0'))
    list = keepMaps(list, one('m0-in-in', ROOT, 1, 'm0-in'))
    for (let i = 1; i <= 12; i++) list = keepMaps(list, one(`m${i}`))
    expect(list.some(m => m.id.startsWith('m0'))).toBe(false)
    expect(list.filter(m => m.root === ROOT).length).toBe(12)
    expect(list.some(m => m.id === 'else')).toBe(true)
  })
  test('all of them together stay far below what the store holds', () => {
    let list: SavedMap[] = []
    for (let i = 0; i < 40; i++) list = keepMaps(list, one(`m${i}`, `/w/${i}`, 90_000))
    expect(JSON.stringify(list).length <= 1_000_000).toBe(true)
    expect(list[0]!.id).toBe('m39')
    expect(keepMaps(list, one('huge', ROOT, 400_000)).some(m => m.id === 'huge')).toBe(false)
  })
})

describe('what is out of date', () => {
  const map: WayMap = {
    version: 1, id: 'm', title: 't', arrows: [],
    boxes: [
      { id: 'login', label: 'Login', files: ['a.ts'], ref: { path: 'a.ts', line: 3, symbol: 'login' }, status: 'checked' },
      { id: 'other', label: 'Other', files: ['a.ts'], ref: { path: 'a.ts', line: 9, symbol: 'other' }, status: 'checked' },
      { id: 'conf', label: 'Config', files: ['b.json', 'c.json'], status: 'guess' },
    ],
  }
  const old = new Map([['a.ts', CODE], ['b.json', '1'], ['c.json', '2']])
  const prints = staleBoxes(map, old, {}).prints
  const now = (path: string, text?: string) => {
    const next = new Map(old)
    if (text === undefined) next.delete(path)
    else next.set(path, text)

    return staleBoxes(map, next, prints)
  }
  test('nothing changed, nothing is marked', () => {
    expect(staleBoxes(map, old, prints).stale).toEqual({})
  })
  test('only the box whose own code changed is marked', () => {
    expect(now('a.ts', CODE.replace('return 1', 'return 5')).stale).toEqual({ login: 'outdated' })
    expect(now('b.json', '7').stale).toEqual({ conf: 'outdated' })
  })
  test('code that only moved is not marked, and its line follows', () => {
    const got = now('a.ts', `// new\n// lines\n// here\n// and\n// more\n${CODE}`)
    expect(got.stale).toEqual({})
    expect(got.map.boxes.map(box => box.ref?.line)).toEqual([8, 14, undefined])
  })
  test('of many places with the same word, the one with the same code is the one that moved', () => {
    const routes = (name: string) => [`router.post('/${name}', (req) => {`, `  login(req, '${name}')`, '})', ''].join('\n')
    const file = ['a', 'b', 'c', 'd', 'e'].map(routes).join('\n')
    const many: WayMap = { version: 1, id: 'm', title: 't', arrows: [], boxes: [{ id: 'c', label: 'C', files: ['r.ts'], ref: { path: 'r.ts', line: 12, symbol: 'login' }, status: 'checked' }] }
    const first = staleBoxes(many, new Map([['r.ts', file]]), {})
    const line = first.map.boxes[0]!.ref!.line!
    const moved = staleBoxes(first.map, new Map([['r.ts', '// 1\n// 2\n// 3\n' + file]]), first.prints)
    expect(moved.stale).toEqual({})
    expect(moved.map.boxes[0]!.ref!.line).toBe(line + 3)
    const edited = staleBoxes(first.map, new Map([['r.ts', file.replace("'c')", "'x')")]]), first.prints)
    expect(edited.stale).toEqual({ c: 'outdated' })
  })
  test('a renamed symbol and a deleted file are gone', () => {
    const renamed = now('a.ts', CODE.replace('login', 'signIn'))
    expect(renamed.stale).toEqual({ login: 'gone' })
    expect(renamed.map.boxes[0]!.status).toBe('guess')
    expect(now('a.ts').stale).toEqual({ login: 'gone', other: 'gone' })
    expect(now('b.json').stale).toEqual({ conf: 'outdated' })
  })
})

/** A folder of files and a store that outlives the session. */
const world = (on: On, store = new Map<string, unknown>(), files: Record<string, string> = { 'a.ts': CODE }) => {
  const w = { store, files, said: [] as string[], beside: [] as string[], isFull: false }
  const rel = (path: string) => path.replace(`${ROOT}/`, '')
  on('store.get', (_, e) => ({ value: store.get(e.key), version: store.has(e.key) ? 1 : 0 }))
  on('store.set', (_, e) => {
    if (w.isFull) throw new Error('over 4 MiB')
    store.set(e.key, e.value)

    return { value: { isSet: true, version: 1 }, version: 1 } as never
  })
  let now = 0
  on('clock.now', () => ({ value: ++now }))
  on('session.root', () => ({ value: ROOT }))
  on('ui.status', () => ({ value: undefined }))
  on('ui.log', () => ({ value: undefined }))
  on('ui.toast', () => ({ value: undefined }))
  on('ui.open', () => ({ value: { isPlaced: true } }) as never)
  on('session.append', (_, e, next) => {
    if (e.message.type === 'user') w.beside.push(JSON.stringify(e.message.content))

    return next(e)
  })
  on('prompt.submit', (_, e) => { w.said.push(e.text); return { text: e.text } as never })
  on('fs.exists', (_, e) => ({ value: rel(e.path) in files }))
  on('fs.read', (_, e) => {
    const text = files[rel(e.path)]
    if (text === undefined) throw new Error('ENOENT')

    return { value: text }
  })
  on('fs.stat', (_, e) => {
    const isFile = rel(e.path) in files
    if (!isFile && /\.\w+$/.test(e.path)) throw new Error('ENOENT')

    return { value: { kind: isFile ? 'file' : 'dir', size: 1, mtimeMs: 1, isLink: false, realPath: e.path } }
  })
  on('process.run', () => ({ value: { exitCode: 1, stdout: '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }))

  return w
}
/** Two maps that share no box are two maps; `/map <question>` cannot be typed in the test kit. */
const drawOther = ($: Engine, title: string) =>
  $.tool.call({ tool: 'mcp__youarehere__draw_map', title, boxes: [{ id: 'x', label: 'X', files: ['a.ts'] }], arrows: [] })
const draw = ($: Engine, title: string) =>
  $.tool.call({ tool: 'mcp__youarehere__draw_map', title, boxes: [{ id: 'login', label: 'Login', ref: { path: 'a.ts', symbol: 'login' } }, { id: 'other', label: 'Other', ref: { path: 'a.ts', symbol: 'other' } }], arrows: [] })
const map = async ($: Engine, args: string) => ((await $.command.run({ command: 'map', args } as never)) as { text?: string }).text ?? ''
const pane = async ($: Engine) => {
  const props = { title: 'You Are Here', isFocused: true, bodyColumns: 90, placement: 'dock', scroll: { offset: 0, bodyRows: 30 }, view: {} }

  return $.ui.mount({ plugin: 'youarehere', component: 'Pane', requestId: 'youarehere', surface: 'terminal', props } as never)
}

describe('in a session', () => {
  test('a map from an earlier session opens with what changed since, and r asks for those boxes', async ($, on) => {
    const w = world(on)
    await draw($, 'sign in')
    expect((w.store.get('maps') as SavedMap[]).length).toBe(1)
    await drawOther($, 'two')
    w.files['a.ts'] = CODE.replace('return 1', 'return 5')
    expect(await map($, 'open 2')).toMatch(/sign in[^]*1 box is out of date/)
    const ui = await pane($)
    const text = (await ui.findAll({ type: 'Text' })).map(one => one.text).join('\n')
    expect(text).toMatch(/1 box out of date/)
    expect(text).toMatch(/─ outdated /)
    await ui.press({ key: 'refresh' })
    expect(w.said.at(-1)).toBe('Update the map "sign in"')
    // The map itself goes beside the words: Claude in a new session has never seen it, and the person need not read it.
    const [{ text: note }] = JSON.parse(w.beside.at(-1)!) as [{ text: string }]
    expect(note).toMatch(/Changed: Login \(a\.ts\)\./)
    expect(note).not.toMatch(/Changed:[^]*Other/)
    expect(JSON.parse(note.split('\n')[1]!)).toEqual({
      title: 'sign in', arrows: [],
      boxes: [
        { id: 'login', label: 'Login', files: ['a.ts'], ref: { path: 'a.ts', symbol: 'login', line: 3 } },
        { id: 'other', label: 'Other', files: ['a.ts'], ref: { path: 'a.ts', symbol: 'other', line: 9 } },
      ],
    })
    await ui.unmount()
  })
  test('the list names them, the newest first', async ($, on) => {
    world(on)
    expect(await map($, 'list')).toMatch(/No saved maps/)
    await draw($, 'first try')
    await draw($, 'first')
    await drawOther($, 'second')
    expect(await map($, 'list')).toMatch(/^1\. second[^]*\n2\. first \(2 boxes, today\)\nOpen/)
    expect(await map($, 'open 7')).toMatch(/no map 7/i)
  })
  test('a plan is not kept as a map, and its boxes are never marked out of date', async ($, on) => {
    const w = world(on)
    await draw($, 'sign in')
    await $.tool.call({
      tool: 'mcp__youarehere__propose_plan', name: 'shorter login', task: 'shorter login',
      boxes: [{ id: 'login', label: 'Login', ref: { path: 'a.ts', symbol: 'login' } }], arrows: [],
      changes: [{ box: 'login', kind: 'change', files: ['a.ts'], why: 'Shorter.' }],
    } as never)
    w.files['a.ts'] = CODE.replace('return 1', 'return 5')
    await map($, '')
    const ui = await pane($)
    const text = (await ui.findAll({ type: 'Text' })).map(one => one.text).join('\n')
    await ui.unmount()
    expect(text).toMatch(/shorter login/)
    expect(text).not.toMatch(/out of date|outdated/)
    expect((w.store.get('maps') as SavedMap[]).length).toBe(1)
  })
  test('a store that is full loses the map, and nothing else', async ($, on) => {
    const w = world(on)
    w.isFull = true
    const drawn = await draw($, 'sign in')
    expect(drawn.deny).toBe(undefined)
    expect(String(drawn.result)).toMatch(/Drawn: 2 boxes/)
  })
})
