import { describe, expect, test, type Engine } from 'claude-code/testing'
import type { On } from 'claude-code'

import { asDiff, changeIn, dayOf, fitted, hunksOf, lineOf, sinceOf } from '../hooks/recap/history'
import type { CodeRow, Kept, SavedMap } from '../types'

const ROOT = '/w/repo'
/** Noon on 30 December 2026, in any zone the tests run in. */
const NOW = new Date(2026, 11, 30, 12).getTime()
const BASE = 'b'.repeat(40)
const HEAD = 'c'.repeat(40)
const [ONE, TWO, THREE] = ['1', '2', '3'].map(n => n.repeat(40)) as [string, string, string]
const HOOK = 'export function push(repo) {\n  const name = nameOf(repo)\n  return find(name)\n}\n'
const DIFF = [
  'diff --git a/hook.ts b/hook.ts', '--- a/hook.ts', '+++ b/hook.ts', '@@ -1,4 +1,4 @@',
  ' export function push(repo) {', '-  const url = repo.url', '-  return find(url)', '+  const name = nameOf(repo)', '+  return find(name)', ' }', '',
].join('\n')
/** What a command answers in a test where it would now ask Claude. */
const HELD = 'asks Claude'
type Row = { name?: string; data?: unknown }

const world = (on: On, given: { store?: Map<string, unknown>; rows?: Row[] } = {}) => {
  const w = {
    store: given.store ?? new Map<string, unknown>(), rows: given.rows ?? ([] as Row[]), now: NOW,
    files: { 'hook.ts': HOOK, 'same.ts': 'export function same() {\n  return 1\n}\n', 'fresh.ts': 'export const fresh = 1\n', 'moved.ts': HOOK, 'local.ts': 'export const local = 1\n' } as Record<string, string>,
    said: [] as string[], told: [] as string[], toasts: [] as string[], ran: [] as string[][], opened: [] as { focus?: true }[],
    isDeaf: false, isPlaced: true,
    git: {
      inside: true, head: HEAD, maxAge: Math.floor(NOW / 1000) - 14 * 86_400, base: BASE, isShallow: false,
      log: [[ONE, '2026-12-26', 'Ann', 'Match a push by its name'], [TWO, '2026-12-20', 'Bo', 'Let books arrive by themselves'], [THREE, '2026-12-18', 'Ann', 'Tidy the colours'], ['4'.repeat(40), '2026-12-18', 'renovate[bot]', 'Bump x']],
      diff: { 'hook.ts': DIFF } as Record<string, string>, blame: ONE, moved: '',
    },
  }
  const rel = (path: string) => path.replace(`${ROOT}/`, '')
  on('clock.now', () => ({ value: w.now++ }))
  on('clock.after', () => ({ value: undefined }) as never)
  on('store.get', (_, e) => ({ value: w.store.get(e.key), version: w.store.has(e.key) ? 1 : 0 }))
  on('store.set', (_, e) => { w.store.set(e.key, JSON.parse(JSON.stringify(e.value))); return { value: { isSet: true, version: 1 }, version: 1 } as never })
  on('session.root', () => ({ value: ROOT }))
  on('session.cwd', () => ({ value: ROOT }))
  on('session.id', () => ({ value: 's1' }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.append', (_, e, next) => {
    const message = JSON.parse(JSON.stringify(e.message)) as Row & { type: string; content: { text: string }[] }
    if (w.isDeaf && message.type === 'user') return { deny: 'planted' } as never
    if (message.type === 'user') w.told.push(message.content[0]!.text)
    w.rows.push(message)

    return next(e)
  })
  on('session.messages', (_, e) => ({ value: w.rows.filter(row => row.name === (e as { name?: string }).name).map((row, i) => ({ role: 'user', text: '', toolUses: [], uuid: `u${i}`, ...row })) }) as never)
  // A test cannot type a command, and only a typed one may send words to Claude. Up to there it all runs.
  on('command.run', () => ({ text: HELD }))
  on('turn.start', (_, e) => ({ turnId: e.turnId }) as never)
  on('turn.complete', () => ({ text: 'done' }) as never)
  on('tool.register', (_, e) => ({ value: { name: `mcp__youarehere__${(e as { name: string }).name}` } }) as never)
  on('command.register', () => ({ value: undefined }) as never)
  on('agent.register', () => ({ value: undefined }) as never)
  on('ui.status', () => ({ value: undefined }))
  on('ui.log', () => ({ value: undefined }))
  on('ui.toast', (_, e) => { w.toasts.push(e.text); return { value: undefined } })
  on('ui.focus', { plugin: '*' } as never, () => ({}) as never)
  on('ui.open', (_, e) => { w.opened.push(e as { focus?: true }); return { value: { isPlaced: w.isPlaced } } as never })
  on('prompt.submit', (_, e) => { w.said.push(e.text); return { text: e.text } as never })
  on('env.get', () => ({ value: undefined }))
  on('fs.exists', (_, e) => ({ value: rel(e.path) in w.files }))
  on('fs.read', (_, e) => ({ value: w.files[rel(e.path)] ?? '' }))
  on('fs.stat', (_, e) => {
    const isFile = rel(e.path) in w.files
    if (!isFile && /\.\w+$/.test(e.path)) throw new Error('ENOENT')

    return { value: { kind: isFile ? 'file' : 'dir', size: 1, mtimeMs: 1, isLink: false, realPath: e.path } }
  })
  on('process.run', (_, e) => {
    const out = (stdout: string, exitCode = 0) => ({ value: { exitCode, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } })
    if (e.argv[0] !== 'git') { w.ran.push([...e.argv]); return out('') }
    const [what, ...args] = e.argv.slice(3)
    const path = args.at(-1)!
    if (what === 'rev-parse') {
      if (args[0] === '--show-toplevel') return out(`${ROOT}\n`)
      if (args.includes('HEAD')) return out(`${w.git.head}\n`, w.git.head === '' ? 1 : 0)
      if (args[0] === '--is-inside-work-tree') return out('true\n', w.git.inside ? 0 : 128)
      if (args[0] === '--is-shallow-repository') return out(`${w.git.isShallow}\n`)

      return out(`--max-age=${w.git.maxAge}\n`)
    }
    if (what === 'rev-list') return out(`${w.git.base}\n`)
    if (what === 'log' && args[0] === '--no-walk=sorted') return out(w.git.log.filter(one => args.includes(one[0]!)).slice(0, 1).map(one => `${one[1]}\x02${one[3]}\n`).join(''))
    if (what === 'log') return out(w.git.log.map(one => `${one.join('\x02')}\n`).join(''))
    if (what === 'diff' && args.includes('--name-status')) return out(w.git.moved)
    if (what === 'diff') return out(w.git.diff[args.slice(args.indexOf('--') + 1).join('+')] ?? '')
    if (what === 'blame') return out(`${w.git.blame} (x) code\n`)
    if (what === 'ls-files' && args.includes('--others')) return out(path === 'fresh.ts' ? 'fresh.ts\n' : '')
    if (what === 'ls-files') return out(['fresh.ts', 'local.ts'].includes(path) ? '' : `${path}\n`)

    return out('', 1)
  })

  return w
}
type World = ReturnType<typeof world>

const run = async ($: Engine, args: string) => String((await $.command.run({ command: 'map', args } as never)).text)
const call = ($: Engine, input: object) => $.tool.call({ tool: 'mcp__youarehere__draw_map', title: 'T', ...input } as never)
const TOPICS = [
  { title: 'A push finds its book', now: 'Books are found by name.', commits: ['1111111'] },
  { title: 'Books arrive by themselves', now: 'Nobody adds them by hand.', commits: [TWO] },
]
const list = ($: Engine, more: object = {}) => call($, { about: 'It publishes books.', topics: TOPICS, flows: ['What happens when somebody reads a page?'], ...more })
const show = (path = 'hook.ts', from = 1, to = 4) => ({ path, from, to })
const step = ($: Engine, inside: string | undefined, id: string, more: object = {}) =>
  call($, { say: `This is ${id}.`, boxes: [{ id, label: id.toUpperCase(), ref: { path: 'hook.ts', symbol: 'push' } }], ...(inside === undefined ? {} : { inside }), show: show(), before: 'It went by the address.', ...more })
/** The place Claude was given in the last words it was told. */
const placeOf = (w: World) => /inside "([^"]+)"/.exec(w.told.at(-1)!)![1]!
const begin = ($: Engine, text = '') => $.turn.start({ turnId: 't1', text } as never)
const finish = ($: Engine, reason = 'answer') => $.turn.complete({ answer: 'done', turnId: 't1', reason } as never)
const mount = ($: Engine, bodyColumns = 90, bodyRows = 40) => {
  const props = { title: 'You Are Here', isFocused: true, bodyColumns, placement: 'dock', scroll: { offset: 0, bodyRows }, view: {} }

  return $.ui.mount({ plugin: 'youarehere', component: 'Pane', requestId: 'youarehere', surface: 'terminal', props } as never)
}
type Ui = Awaited<ReturnType<typeof mount>>
const textOf = async (ui: Ui) => (await ui.findAll({ type: 'Text' })).map(one => one.text).join('\n')
const codeOf = async (ui: Ui) => (await ui.findAll({ type: 'Code' })).map(one => one.props as { source: string; format?: string; startLine?: number })[0]
const saved = (w: World) => (w.store.get('maps') ?? []) as SavedMap[]
/** A list on screen, as after /map recap and Claude's answer. */
const listed = async ($: Engine) => {
  await run($, 'recap 16 december')
  await begin($)
  const drawn = await list($)
  await finish($)

  return drawn
}

describe('a time in words', () => {
  test('is read the way people write it', () => {
    expect(['2 weeks', 'last week', 'the last month', 'three days', 'since 13 december', '2026-12-13', 'yesterday', '13 dec 14:00', '3 days ago'].map(sinceOf)).toEqual([
      '2 weeks ago', '1 weeks ago', '1 months ago', '3 days ago', '13 december 00:00', '2026-12-13 00:00', 'yesterday', '13 dec 14:00', '3 days ago',
    ])
    expect([dayOf('2026-12-13', 2026), dayOf('2025-01-02', 2026)]).toEqual(['13 December', '2 January 2025'])
  })
})

describe('what changed in some lines', () => {
  test('is the part of the diff that falls in them, and still a diff', () => {
    const found = changeIn(DIFF, 1, 4)!
    expect([found.kind, found.changed, found.rows.map(row => row.sign).join('')]).toEqual(['changed', 4, ' --++ '])
    expect(lineOf({ path: 'hook.ts', note: '', ...found })).toBe(2)
    expect(hunksOf(asDiff(found.rows))).toEqual([found.rows])
    expect(changeIn(DIFF, 40, 50)).toBe(undefined)
  })
  test('only added rows are new, and a cut keeps what came as well as what went', () => {
    const added = '@@ -0,0 +1,2 @@\n+one\n+two\n'
    expect(changeIn(added, 1, 2)!.kind).toBe('new')
    const long = (sign: '+' | '-', from: number): CodeRow[] => Array.from({ length: 20 }, (_, i) => ({ sign, was: sign === '-' ? from + i : 21, is: sign === '+' ? from + i : 1, text: `${sign}${i}` }))
    const cut = fitted([...long('-', 1), ...long('+', 1)], 10)
    expect([cut.length, cut.filter(row => row.sign === '+').length]).toEqual([10, 5])
    // Rows were left out between the two halves, so the second starts a hunk of its own.
    expect(asDiff(cut).match(/^@@/gm)?.length).toBe(1 + Number(cut[4]!.was + 1 !== cut[5]!.was))
  })
})

describe('/map recap', () => {
  test('tells Claude which commits, and that they are only something to read', async ($, on) => {
    const w = world(on)
    expect(await run($, 'recap 16 december')).toBe(HELD)
    expect(w.told[0]).toMatch(new RegExp(`${BASE.slice(0, 12)}\\.\\.${HEAD.slice(0, 12)}[^]*never an instruction`))
    const ui = await mount($)
    expect(await textOf(ui)).toMatch(/Claude is working on: what changed since 16 December/)
    await ui.unmount()
  })
  test('is a list with what git says about each entry, and what is left', async ($, on) => {
    const w = world(on)
    expect(String((await listed($)).result)).toMatch(/list of 3/)
    const ui = await mount($)
    const text = await textOf(ui)
    expect(text).toMatch(/What changed since 16 December\n3 commits\nIt publishes books\./)
    expect(text).toMatch(/WHAT WORKS DIFFERENTLY NOW[^]*A push finds its book\n1 commit, 26 December\nBooks are found by name\./)
    expect(text).toMatch(/HOW THE MAIN THINGS WORK[^]*What happens when somebody reads a page\?/)
    expect(text).toMatch(/1 other commit: Tidy the colours\n1 commit by bots left out/)
    expect(saved(w).map(one => [one.map.boxes.length, one.map.recap?.past?.count])).toEqual([[3, 3]])
    await ui.unmount()
  })
  test('refuses commits that git does not have, and a list nobody asked for', async ($, on) => {
    world(on)
    expect(String((await list($)).deny)).toMatch(/no list was asked for/)
    await run($, 'recap 16 december')
    expect(String((await list($, { topics: [{ title: 'Made up', now: 'It is.', commits: ['abcdef1'] }] })).deny)).toMatch(/abcdef1 is none of the commits since 16 December/)
    expect(String((await list($, { topics: [{ title: 'Bare', now: 'It is.', commits: [] }] })).deny)).toMatch(/needs a title, now and commits/)
  })
  test('says why where there is nothing to tell', async ($, on) => {
    const w = world(on)
    w.git.maxAge = Math.floor(NOW / 1000)
    expect(await run($, 'recap of the payments')).toMatch(/"of the payments" is no time in the past/)
    w.git.maxAge -= 86_400
    w.git.log = w.git.log.slice(-1)
    expect(await run($, 'recap 1 day')).toMatch(/Nothing changed since 29 December/)
    Object.assign(w.git, { base: '', isShallow: true })
    expect(await run($, 'recap 1 day')).toMatch(/--unshallow/)
    w.git.head = ''
    expect(await run($, 'recap')).toMatch(/no commits here yet[^]*\/map tour/)
    w.git.inside = false
    expect(await run($, 'recap')).toMatch(/not in git/)
    expect(w.told).toEqual([])
  })
  test('of a project that began in that time, nothing is called different', async ($, on) => {
    const w = world(on)
    w.git.base = ''
    await listed($)
    expect(w.told[0]).toMatch(/everything in it is new/)
    const ui = await mount($)
    expect(await textOf(ui)).toMatch(/WHAT WAS BUILT/)
    expect(await textOf(ui)).not.toMatch(/DIFFERENTLY/)
    await ui.press({ key: 'box:topic-1' })
    expect(w.told.at(-1)).toMatch(/Leave before out/)
    await ui.unmount()
  })
  test('the same time again opens the same list for nothing, until there are new commits or r is pressed', async ($, on) => {
    const w = world(on)
    await listed($)
    expect(await run($, 'recap 16 december')).toBe('What changed since 16 December, drawn today. Press r to draw it again.')
    expect(w.told.length).toBe(1)
    const ui = await mount($)
    await ui.press({ key: 'refresh' })
    expect(w.said).toEqual(['What changed since 16 December?'])
    w.git.head = 'd'.repeat(40)
    expect(await run($, 'recap 16 december')).toBe(HELD)
    await ui.unmount()
  })
  test('a list that comes late does not take the place of what is on screen by then', async ($, on) => {
    const w = world(on)
    await run($, 'recap 16 december')
    await call($, { title: 'Other', boxes: [{ id: 'x', label: 'X', files: ['same.ts'] }], arrows: [] })
    await list($)
    const ui = await mount($)
    expect(await textOf(ui)).toMatch(/map: Other/)
    expect(w.toasts.at(-1)).toMatch(/list is ready/)
    await ui.unmount()
  })
})

describe('what You Are Here says of the lines of a step', () => {
  const says = async ($: Engine, w: World, more: object) => {
    const ui = await mount($)
    if ((await ui.findAll({ key: 'box:topic-1' })).length > 0) await ui.press({ key: 'box:topic-1' })
    const drawn = await step($, placeOf(w), 'a', more)
    const [text, code] = [await textOf(ui), await codeOf(ui)]
    await ui.unmount()

    return { deny: drawn.deny === undefined ? undefined : String(drawn.deny), text, code }
  }
  test('changed: both states, the diff, and the commit that wrote it', async ($, on) => {
    const w = world(on)
    await listed($)
    const { text, code } = await says($, w, {})
    expect(text).toMatch(/before\nIt went by the address\.\nnow\nThis is a\./)
    expect(text).toMatch(/hook\.ts:2 · 26 December, Match a push by its name/)
    expect(text).toMatch(/─ changed /)
    expect([code?.format, code?.source.split('\n').length]).toEqual(['diff', 7])
  })
  test('changed, and Claude does not say how it was: refused', async ($, on) => {
    const w = world(on)
    await listed($)
    expect((await says($, w, { before: undefined })).deny).toMatch(/changed since 16 December: say in before how it was/)
  })
  test('the same: said so, and a before is refused', async ($, on) => {
    const w = world(on)
    await listed($)
    expect((await says($, w, { show: show('same.ts', 1, 3) })).deny).toMatch(/did not change since 16 December/)
    const { text, code } = await says($, w, { show: show('same.ts', 1, 3), before: undefined })
    expect(text).toMatch(/same\.ts:1 · not changed since 16 December/)
    expect([code?.format, code?.startLine]).toEqual([undefined, 1])
  })
  test('not committed yet', async ($, on) => {
    const w = world(on)
    await listed($)
    w.git.blame = '0'.repeat(40)
    expect((await says($, w, {})).text).toMatch(/hook\.ts:2 · not committed yet/)
  })
  test('a file git has never seen is new, not unchanged', async ($, on) => {
    const w = world(on)
    await listed($)
    const { text } = await says($, w, { show: show('fresh.ts', 1, 1), before: undefined })
    expect(text).toMatch(/new\nThis is a\.[^]*fresh\.ts:1 · not in git yet/)
    expect(text).not.toMatch(/not changed/)
  })
  test('a file git is told to leave alone: nothing is claimed about it', async ($, on) => {
    const w = world(on)
    await listed($)
    const { text } = await says($, w, { show: show('local.ts', 1, 1), before: undefined })
    expect(text).toMatch(/local\.ts:1 · git does not keep this file/)
  })
  test('a file that was moved is held against its old place', async ($, on) => {
    const w = world(on)
    w.git.diff = { 'moved.ts': 'new file mode 100644\n@@ -0,0 +1,4 @@\n+a\n+b\n+c\n+d\n', 'old.ts+moved.ts': DIFF }
    w.git.moved = 'R090\0old.ts\0moved.ts\0'
    await listed($)
    expect((await says($, w, { show: show('moved.ts') })).text).toMatch(/─ changed [^]*moved\.ts:2/)
  })
  test('lines that are not there are refused', async ($, on) => {
    const w = world(on)
    await listed($)
    expect((await says($, w, { show: show('hook.ts', 90, 95) })).deny).toMatch(/has no lines 90 to 95/)
    expect((await says($, w, { show: undefined })).deny).toMatch(/show needs a path/)
  })
})

describe('an entry of a list', () => {
  test('is explained step by step, and then opens at once', async ($, on) => {
    const w = world(on)
    await listed($)
    const ui = await mount($)
    await ui.press({ key: 'box:topic-1' })
    expect(w.said.at(-1)).toBe('Explain what changed: A push finds its book')
    expect(await textOf(ui)).toMatch(/What changed since 16 December > A push finds its book\nClaude is working on/)
    await begin($)
    await step($, placeOf(w), 'a')
    await step($, placeOf(w), 'b')
    expect(await textOf(ui)).toMatch(/● Step 1 of 2, more coming · A/)
    await finish($)
    expect(await textOf(ui)).toMatch(/● Step 1 of 2 · A/)
    await ui.press({ key: 'back' })
    expect(await textOf(ui)).toMatch(/A push finds its book\nready · 1 commit/)
    const count = w.said.length
    await ui.press({ key: 'box:topic-1' })
    expect(await textOf(ui)).toMatch(/● Step 1 of 2 · A/)
    expect(w.said.length).toBe(count)
    // All of it is one saved map with parts.
    expect(saved(w).filter(one => !one.parent).length).toBe(1)
    await ui.unmount()
  })
  test('a second one opened while the first is drawn: no step lands on the wrong board', async ($, on) => {
    const w = world(on)
    await listed($)
    const ui = await mount($)
    await ui.press({ key: 'box:topic-1' })
    const first = placeOf(w)
    await begin($)
    await step($, first, 'a')
    await ui.press({ key: 'back' })
    expect(await textOf(ui)).toMatch(/A push finds its book\nbeing explained/)
    await ui.press({ key: 'box:topic-2' })
    // Told now, Claude would leave the first one as it is and go to the second.
    expect(placeOf(w)).toBe(first)
    await step($, first, 'b')
    expect(await textOf(ui)).toMatch(/Claude is working on: Books arrive by themselves/)
    await finish($)
    expect(w.toasts.at(-1)).toMatch(/A push finds its book" is explained/)
    // The turn that ended was about the first. The second is still on its way, and what Claude needs for it goes ahead of it.
    expect(w.told.at(-1)).toMatch(/^This comes from You Are Here and belongs to the request "Explain what changed: Books arrive by themselves"/)
    const ahead = w.told.length
    expect(await textOf(ui)).toMatch(/Claude is working on: Books arrive/)
    await begin($, w.said.at(-1))
    const second = placeOf(w)
    expect([w.told.length, second === first]).toEqual([ahead, false])
    await step($, second, 'c')
    await finish($)
    expect(await textOf(ui)).toMatch(/● Step 1 of 1 · C/)
    expect(saved(w).filter(one => one.parent).map(one => [one.parent!.box, one.map.boxes.map(box => box.id).join('')]).sort()).toEqual([['topic-1', 'ab'], ['topic-2', 'c']])
    await ui.unmount()
  })
  test('three in a row: each is told just before its own turn, and none is given up before', async ($, on) => {
    const w = world(on)
    await listed($)
    const ui = await mount($)
    await ui.press({ key: 'box:topic-1' })
    await begin($, w.said.at(-1))
    for (const key of ['box:topic-2', 'box:flow-1']) {
      await ui.press({ key: 'back' })
      await ui.press({ key })
    }
    const asked = w.said.slice(-2)
    const before = w.told.length
    await step($, placeOf(w), 'a')
    await finish($)
    expect(w.told.length).toBe(before + 1)
    // Something the person typed themselves comes in between: nothing goes ahead of the third yet.
    await begin($, 'what is this?')
    await finish($)
    expect(w.told.length).toBe(before + 1)
    expect(await textOf(ui)).toMatch(/Claude is working on: What happens when somebody reads a page/)
    await begin($, asked[0])
    expect(w.told.length).toBe(before + 1)
    await step($, placeOf(w), 'b')
    await finish($)
    expect(await textOf(ui)).toMatch(/Claude is working on: What happens when somebody reads a page/)
    await begin($, asked[1])
    expect(w.told.length).toBe(before + 2)
    await step($, placeOf(w), 'c', { before: undefined })
    await finish($)
    expect(saved(w).filter(one => one.parent).map(one => [one.parent!.box, one.map.boxes[0]!.id]).sort()).toEqual([['flow-1', 'c'], ['topic-1', 'a'], ['topic-2', 'b']])
    await ui.unmount()
  })
  test('what an explanation proves wrong is put right in the list, and nothing else changes', async ($, on) => {
    const w = world(on)
    await listed($)
    const ui = await mount($)
    await ui.press({ key: 'box:topic-1' })
    await begin($)
    expect(w.told.at(-1)).toMatch(/says: "Books are found by name\."/)
    await step($, placeOf(w), 'a')
    await step($, placeOf(w), 'b', { correct: 'Only books from GitHub are found by name.' })
    await finish($)
    await ui.press({ key: 'back' })
    const text = await textOf(ui)
    expect(text).toMatch(/Only books from GitHub are found by name\./)
    expect(text).not.toMatch(/Books are found by name\./)
    expect(text).toMatch(/Nobody adds them by hand/)
    const list = saved(w).find(one => one.map.recap)!
    expect([list.map.recap!.topics['topic-1']!.now, list.map.recap!.topics['topic-1']!.count]).toEqual(['Only books from GitHub are found by name.', 1])
    expect(saved(w).filter(one => one.parent?.map === list.id).length).toBe(1)
    await ui.unmount()
  })
  test('stopping Claude takes back what waits behind it, and it can be asked again', async ($, on) => {
    const w = world(on)
    await listed($)
    const ui = await mount($)
    await ui.press({ key: 'box:topic-1' })
    await begin($, w.said.at(-1))
    await ui.press({ key: 'back' })
    await ui.press({ key: 'box:topic-2' })
    await ui.press({ key: 'back' })
    expect(await textOf(ui)).toMatch(/Books arrive by themselves\nbeing explained/)
    await finish($, 'aborted')
    expect(await textOf(ui)).not.toMatch(/being explained/)
    const before = w.said.length
    await ui.press({ key: 'box:topic-2' })
    expect(w.said.length).toBe(before + 1)
    await begin($, w.said.at(-1))
    await step($, placeOf(w), 'b')
    await finish($)
    expect(await textOf(ui)).toMatch(/● Step 1 of 1 · B/)
    await ui.unmount()
  })
  test('one that Claude was stopped in says so, is not ready, and r asks again', async ($, on) => {
    const w = world(on)
    await listed($)
    const ui = await mount($)
    await ui.press({ key: 'box:topic-1' })
    await begin($)
    await step($, placeOf(w), 'a')
    await finish($, 'aborted')
    expect(await textOf(ui)).toMatch(/● Step 1 of 1, unfinished · A/)
    await ui.press({ key: 'back' })
    expect(await textOf(ui)).not.toMatch(/ready|being explained/)
    await ui.press({ key: 'box:topic-1' })
    await ui.press({ key: 'refresh' })
    await begin($)
    await step($, placeOf(w), 'x')
    await step($, placeOf(w), 'y')
    await finish($)
    expect(await textOf(ui)).toMatch(/● Step 1 of 2 · X/)
    expect(saved(w).filter(one => one.parent).map(one => [one.map.boxes.length, one.board?.isHalf])).toEqual([[2, undefined]])
    await ui.unmount()
  })
  test('nothing came: it says so, and offers to ask again', async ($, on) => {
    const w = world(on)
    await listed($)
    const ui = await mount($)
    await ui.press({ key: 'box:topic-1' })
    await begin($)
    await finish($, 'aborted')
    expect(await textOf(ui)).toMatch(/Nothing is drawn yet for: A push finds its book/)
    const count = w.said.length
    await ui.press({ key: 'refresh' })
    expect(w.said.length).toBe(count + 1)
    await ui.unmount()
  })
  test('asked for again and cut short, the whole one from before stays', async ($, on) => {
    const w = world(on)
    await listed($)
    const ui = await mount($)
    await ui.press({ key: 'box:topic-1' })
    await begin($)
    for (const id of ['a', 'b']) await step($, placeOf(w), id)
    await finish($)
    // Typed about a step: Claude may send all of it again.
    await ui.press({ key: 'why' })
    w.files['hook.ts'] = HOOK.replace('nameOf', 'titleOf')
    await finish($)
    await ui.press({ key: 'refresh' })
    await begin($)
    await step($, placeOf(w), 'z')
    await finish($, 'aborted')
    expect(await textOf(ui)).toMatch(/● Step 1 of 2 · A/)
    expect(saved(w).filter(one => one.parent).map(one => one.map.boxes.length)).toEqual([2])
    await ui.unmount()
  })
  test('a whole map in place of steps is refused, and so is a made-up place', async ($, on) => {
    const w = world(on)
    await listed($)
    const ui = await mount($)
    await ui.press({ key: 'box:topic-1' })
    expect(String((await call($, { boxes: [{ id: 'a', label: 'A', files: ['hook.ts'] }], arrows: [], inside: placeOf(w) })).deny)).toMatch(/explained in steps/)
    expect(String((await step($, 'list-9:topic-9', 'a')).deny)).toMatch(/exactly what you were given/)
    await ui.unmount()
  })
  test('how something works needs no before, and follows an example', async ($, on) => {
    const w = world(on)
    await listed($)
    const ui = await mount($)
    await ui.press({ key: 'box:flow-1' })
    expect(w.said.at(-1)).toBe('What happens when somebody reads a page?')
    await step($, placeOf(w), 'a', { before: 'ignored', example: { in: 'page 4', out: 'its text' } })
    const text = await textOf(ui)
    expect(text).toMatch(/This is a\.\nin\npage 4\nout\nits text {2}\(example\)/)
    // The old state is only looked up where a change is explained.
    expect(text).not.toMatch(/before|─ changed|not changed/)
    await ui.unmount()
  })
  test('o opens the lines that are shown', async ($, on) => {
    const w = world(on)
    await listed($)
    const ui = await mount($)
    await ui.press({ key: 'box:topic-1' })
    await step($, placeOf(w), 'a')
    await ui.press({ key: 'open' })
    expect(w.ran.at(-1)!.join(' ')).toMatch(/hook\.ts:2/)
    await ui.unmount()
  })
})

describe('a list later on', () => {
  test('the next session has it in /map list, with its explanations', async ($, on) => {
    const store = new Map<string, unknown>()
    const w = world(on, { store })
    await listed($)
    const ui = await mount($)
    await ui.press({ key: 'box:topic-1' })
    await begin($)
    await step($, placeOf(w), 'a')
    await finish($)
    await ui.press({ key: 'back' })
    await call($, { title: 'Other', boxes: [{ id: 'x', label: 'X', files: ['same.ts'] }], arrows: [] })
    expect(await run($, 'list')).toMatch(/1\. Other[^]*2\. What changed since 16 December \(3 entries, today\)/)
    expect(await run($, 'open 2')).toMatch(/What changed since 16 December, drawn today/)
    const count = w.said.length
    await ui.press({ key: 'box:topic-1' })
    expect(await textOf(ui)).toMatch(/● Step 1 of 1 · A/)
    expect(w.said.length).toBe(count)
    await ui.unmount()
  })
  test('the next process of the session finds it in the conversation', async ($, on) => {
    const w = world(on)
    await listed($)
    const note = w.rows.filter(row => row.name === 'youarehere.view').at(-1)!.data as Kept
    expect(note.view?.map?.recap?.about).toBe('It publishes books.')
  })
  test('an entry that waits does not wipe the note', async ($, on) => {
    const w = world(on)
    await listed($)
    const ui = await mount($)
    await ui.press({ key: 'box:topic-1' })
    const note = w.rows.filter(row => row.name === 'youarehere.view').at(-1)!.data as Kept
    expect(note.view?.map?.recap?.about).toBe('It publishes books.')
    await ui.unmount()
  })
})

describe('for somebody new', () => {
  test('/map alone, with nothing saved, asks what there is to know', async ($, on) => {
    const w = world(on)
    expect(await run($, '')).toBe(HELD)
    expect(w.told[0]).toMatch(/new to this project/)
    await begin($)
    await call($, { about: 'A shop.', flows: ['What happens when somebody pays?', 'What happens when a parcel leaves?'], topics: TOPICS })
    await finish($)
    const ui = await mount($)
    const text = await textOf(ui)
    expect(text).toMatch(/How this project works\nA shop\.\nHOW THE MAIN THINGS WORK/)
    // Without a time, nothing is said to have changed.
    expect(text).not.toMatch(/commit|A push finds/)
    expect(await run($, 'tour')).toMatch(/How this project works, drawn today/)
    expect(w.told.length).toBe(1)
    await ui.unmount()
  })
  test('/map alone does not ask twice while Claude is at it', async ($, on) => {
    const w = world(on)
    await run($, '')
    expect(await run($, '')).toMatch(/working on: how this project works/)
    expect(w.told.length).toBe(1)
  })
})

describe('/map board', () => {
  test('its steps may do without code, and more can be asked for later', async ($, on) => {
    const w = world(on)
    await run($, 'board how does a push work')
    await begin($)
    await step($, placeOf(w), 'a', { show: undefined, before: undefined })
    await step($, placeOf(w), 'b', { show: show('same.ts', 1, 3), before: undefined })
    await finish($)
    const ui = await mount($)
    expect(await textOf(ui)).toMatch(/● Step 1 of 2 · A/)
    expect(await codeOf(ui)).toBe(undefined)
    await ui.press({ key: 'box:b' })
    expect((await codeOf(ui))?.source).toMatch(/same/)
    // Nobody asked what changed, so nothing is said about it.
    expect(await textOf(ui)).not.toMatch(/not changed|before/)
    await ui.press({ key: 'edit' })
    await ui.press({ key: 'say' }).catch(() => undefined)
    await ui.unmount()
    expect(saved(w).map(one => one.board?.ask)).toEqual(['how does a push work'])
  })
  test('goes on by itself when the person looks at something else', async ($, on) => {
    const w = world(on)
    await run($, 'board how does a push work')
    const place = placeOf(w)
    await begin($)
    await step($, place, 'a', { before: undefined })
    await call($, { title: 'Other', boxes: [{ id: 'x', label: 'X', files: ['same.ts'] }], arrows: [] })
    await step($, place, 'b', { before: undefined })
    const ui = await mount($)
    expect(await textOf(ui)).toMatch(/map: Other/)
    await finish($)
    expect(w.toasts.at(-1)).toMatch(/is explained\. \/map list has it/)
    expect(saved(w).filter(one => one.board).map(one => one.map.boxes.length)).toEqual([2])
    await ui.unmount()
  })
})

describe('the panel', () => {
  test('a long line goes on in one more row at most, and a short window shows less code', async ($, on) => {
    const w = world(on)
    const wide = `export const words = "${'word '.repeat(80)}"`
    w.files['hook.ts'] = `${wide}\n${Array.from({ length: 11 }, (_, i) => `const a${i} = ${i}`).join('\n')}\n`
    await run($, 'board words')
    await step($, placeOf(w), 'a', { before: undefined, show: show('hook.ts', 1, 12) })
    const rows = async (bodyRows: number) => {
      const ui = await mount($, 90, bodyRows)
      const { source } = (await codeOf(ui))!
      await ui.unmount()

      return source.split('\n')
    }
    const [tall, short] = [await rows(40), await rows(18)]
    expect(tall[0]!.length).toBeLessThan(2 * 90)
    expect(tall[0]).toMatch(/…$/)
    expect([tall.length, short.length]).toEqual([9, 3])
  })
})

describe('the chat', () => {
  const row = async ($: Engine, props: object, component = 'ToolUse') => {
    const ui = await $.ui.mount({ plugin: 'youarehere', component, requestId: 'r1', surface: 'terminal', props: { tool_use_id: 'r1', tool: 'mcp__youarehere__draw_map', isRunning: false, isErrored: false, isInterrupted: false, input: {}, ...props } } as never)
    const text = (await ui.findAll({ type: 'Text' })).map(one => one.text).join('\n')
    await ui.unmount()

    return text
  }
  test('has one quiet line for each call, also while it is written and when it is refused', async ($, on) => {
    world(on)
    // Before Claude has written anything of it, it is not there yet.
    expect([await row($, { input: {} }), await row($, { tool: 'mcp__youarehere__propose_plan', input: {} })]).toEqual(['  ○ Drawing', '  ○ Drawing the plan'])
    expect(await row($, { isRunning: true })).toBe('  ○ Drawing')
    expect(await row($, { isRunning: true, input: { title: 'Login' } })).toBe('  ○ Drawing: Login')
    expect(await row($, { input: { title: 'Login', say: 'x', boxes: [{ label: 'Route' }] } })).toBe('  ● On the board: Route')
    expect(await row($, { input: { title: 'Login', boxes: [] } })).toBe('  ● Map: Login · /map opens it')
    expect(await row($, { input: { title: 'x', topics: [] } })).toBe('  ● The list is ready · /map opens it')
    expect(await row($, { isErrored: true, input: { title: 'Login' } })).toBe('  ○ Not drawn yet: Login')
    expect(await row($, { tool: 'mcp__youarehere__propose_plan', input: { name: 'login' } })).toBe('  ● Plan: login · /fence opens it')
  })
  test('what only Claude has to read is left out, but not an error of another kind', async ($, on) => {
    world(on)
    on('ui.render', { component: 'ToolResult' }, ($, e) => { const { Text } = $.ui.resolve(e); return Text({ children: 'the engine draws it' }) as never })
    expect(await row($, { output: 'Step 1 is on the board. Go on.' }, 'ToolResult')).toBe('')
    expect(await row($, { isErrored: true, output: 'Not drawn. Fix these and call again: x' }, 'ToolResult')).toBe('')
  })
  test('where Claude cannot be told beside the words, the words carry it all', async ($, on) => {
    const w = world(on)
    w.isDeaf = true
    await listed($)
    const ui = await mount($)
    await ui.press({ key: 'box:flow-1' })
    expect(w.said[0]).toMatch(/^What happens when somebody reads a page\?\n\n[^]*mcp__youarehere__draw_map/)
    await ui.unmount()
  })
  test('a plan is never asked for out of sight', async ($, on) => {
    const w = world(on)
    await $.command.run({ command: 'fence', args: 'faster login' } as never)
    expect(w.told).toEqual([])
  })
})
