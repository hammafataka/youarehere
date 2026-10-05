import { describe, expect, test, type Engine } from 'claude-code/testing'
import type { On } from 'claude-code'

import { planFiles } from '../hooks/fence/paths'
import { parsePlan, recordOf } from '../hooks/plan/approve'
import type { FenceRecord } from '../types'

const ROOT = '/w/repo'
const KEY = `fence:${ROOT}`

const record = (): FenceRecord => {
  const parsed = parsePlan(
    {
      name: 'login', boxes: [{ id: 'auth', label: 'Auth', files: ['src/auth.ts'] }],
      changes: [{ box: 'auth', kind: 'change', files: ['src/auth.ts'], why: 'faster' }],
    },
    'x', ROOT,
  )
  if ('errors' in parsed) throw new Error(parsed.errors.join())

  return recordOf({ ...parsed.plan, state: 'approved' })
}

type World = {
  files: Record<string, string>
  committed: Record<string, string>
  links: Record<string, string>
  answers: string[]
  asked: string[]
  ran: string[]
  isGitBroken: boolean
  isStoreBroken: boolean
  /** What Wayfence remembers between sessions. */
  store: Map<string, unknown>
  /** What Claude says when asked why; `undefined` is no answer. */
  reason?: string
  prompts: string[]
}

/** A small folder and a small git beneath the mod, which hears the rest. */
const world = (on: On, { store: kept, ...start }: Partial<Omit<World, 'store'>> & { store?: Record<string, unknown> } = {}): World => {
  const store = new Map(Object.entries(kept ?? { [KEY]: record() }))
  const w: World = {
    store,
    files: { 'src/auth.ts': 'a', 'src/other.ts': 'o' },
    committed: { 'src/auth.ts': 'a', 'src/other.ts': 'o' },
    links: {}, answers: [], asked: [], ran: [], isGitBroken: false, isStoreBroken: false, prompts: [], ...start,
  }
  on('store.get', (_, e) => {
    if (w.isStoreBroken) throw new Error('planted')
    return { value: store.get(e.key), version: store.has(e.key) ? 1 : 0 }
  })
  on('store.set', (_, e) => { store.set(e.key, e.value); return { value: { isSet: true, version: 1 }, version: 1 } as never })
  on('clock.now', () => ({ value: 0 }))
  on('clock.sleep', () => ({ value: undefined }))
  const rel = (path: string) => path.replace(`${ROOT}/`, '')
  const isFolder = (path: string) => path === ROOT || path === '/w' || path === '/' || Object.keys(w.files).some(f => `${ROOT}/${f}`.startsWith(`${path}/`))
  const resolve = (path: string) => w.links[path] ?? path
  on('session.root', () => ({ value: ROOT }))
  on('session.cwd', () => ({ value: ROOT }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('ui.status', () => ({ value: undefined }))
  on('ui.log', () => ({ value: undefined }))
  on('fs.exists', (_, e) => ({ value: rel(resolve(e.path)) in w.files || isFolder(e.path) }))
  on('fs.read', (_, e) => ({ value: w.files[rel(e.path)]! }))
  // No `fs.write` here on purpose: Wayfence puts nothing in the repo, and a try fails the test.
  on('fs.remove', (_, e) => { delete w.files[rel(e.path)]; return { value: undefined } })
  on('fs.stat', (_, e) => {
    const path = resolve(e.path)
    const isFile = rel(path) in w.files
    if (!isFile && !isFolder(path)) throw new Error(`stat ${path} failed: ENOENT`)

    return { value: { kind: isFile ? 'file' : 'dir', size: 1, mtimeMs: 1, isLink: path !== e.path, realPath: path } }
  })
  on('process.run', (_, e) => {
    const args = e.argv.slice(3)
    const out = (stdout: string, exitCode = 0) => ({ value: { exitCode, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } })
    const dirty = [...new Set([...Object.keys(w.files), ...Object.keys(w.committed)])].filter(f => w.files[f] !== w.committed[f])
    if (w.isGitBroken) return out('', 128)
    if (args[0] === 'rev-parse') return out(args[1] === '--is-inside-work-tree' ? 'true\n' : args[1] === '--show-toplevel' ? `${ROOT}\n` : 'head1\n')
    if (args[0] === 'status') return out(dirty.map(f => `${f in w.files ? (f in w.committed ? ' M' : '??') : ' D'} ${f}\0`).join(''))
    if (args[0] === 'hash-object') return out(((e as unknown as { init?: { stdin?: string }; stdin?: string }).init?.stdin ?? (e as unknown as { stdin?: string }).stdin ?? '').split('\n').filter(Boolean).map(f => `id-${w.files[f]}\n`).join(''))
    if (args[0] === 'cat-file') return out('', args[2]!.split(':')[1]! in w.committed ? 0 : 1)
    if (args[0] === 'restore') { const f = args.at(-1)!; w.files[f] = w.committed[f]!; return out('') }

    return out('')
  })
  on('model.complete', (_, e) => {
    w.prompts.push(typeof e.prompt === 'string' ? e.prompt : '')
    const usage = { input_tokens: 0, output_tokens: 0, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 }

    return { value: w.reason === undefined ? { isAnswered: false, reason: 'aborted', usage } : { isAnswered: true, text: w.reason, usage } } as never
  })
  // `$.ui.ask` is a call of the question tool, as in a session.
  on('tool.call', { tool: 'AskUserQuestion' }, (_, e) => {
    const { questions } = e as unknown as { questions: { question: string }[] }
    const { question } = questions[0]!
    w.asked.push(question)
    const answer = w.answers.shift()
    if (answer === undefined) return { deny: 'dismissed' }

    return { result: { questions, answers: { [question]: answer } } as never }
  })
  on('tool.call', (_, e) => {
    const input = e as unknown as { tool: string; file_path?: string; command?: string }
    w.ran.push(input.tool)
    if (input.command?.startsWith('echo ')) w.files[input.command.split('> ')[1]!] = 'x'
    if (input.command?.startsWith('break')) w.isGitBroken = true

    return { result: {}, text: 'ran', ...(input.command === 'ls' ? { isReadOnly: true as const } : {}) }
  })

  return w
}

const kept = (w: World) => w.store.get(KEY) as FenceRecord
const allowed = (w: World) => planFiles(kept(w).plan)

const edit = ($: Engine, path: string) =>
  $.tool.call({ tool: 'Edit', file_path: `${ROOT}/${path}`, old_string: 'o', new_string: 'n' })
const bash = ($: Engine, command: string) => $.tool.call({ tool: 'Bash', command })

describe('edits', () => {
  test('a file in the plan goes through and nobody is asked', async ($, on) => {
    const w = world(on)
    expect((await edit($, 'src/auth.ts')).deny).toBe(undefined)
    expect(w.asked).toEqual([])
  })
  test('a file outside is stopped when nobody answers', async ($, on) => {
    const w = world(on)
    expect((await edit($, 'src/other.ts')).deny).toMatch(/outside the approved plan/)
    expect(w.ran).toEqual([])
    expect(w.asked.length).toBe(1)
  })
  test('only the exact yes lets it through, and the plan then holds it', async ($, on) => {
    const w = world(on, { answers: ['yes sure', 'Add this to the plan'] })
    expect((await edit($, 'src/other.ts')).deny).toMatch(/yes sure/)
    expect((await edit($, 'src/other.ts')).deny).toBe(undefined)
    expect(allowed(w)).toEqual(['src/auth.ts', 'src/other.ts'])
    // The next edit of it asks nothing.
    await edit($, 'src/other.ts')
    expect(w.asked.length).toBe(2)
  })
  test('the question carries the reason Claude gives, on one line', async ($, on) => {
    const w = world(on, { reason: '"The docs name\n\nthe old URL."' })
    await edit($, 'src/other.ts')
    expect(w.asked[0]).toMatch(/Claude's reason: The docs name the old URL\./)
    expect(w.prompts[0]).toMatch(/src\/other\.ts[^]*- o\n\+ n/)
    await bash($, 'echo x > src/other.ts')
    expect(w.asked[1]).toMatch(/Claude's reason: /)
    expect(w.prompts[1]).toMatch(/echo x > src\/other\.ts/)
  })
  test('no reason still asks, and a planned edit costs no call', async ($, on) => {
    const w = world(on)
    await edit($, 'src/auth.ts')
    expect(w.prompts).toEqual([])
    expect((await edit($, 'src/other.ts')).deny).toMatch(/outside the approved plan/)
    expect(w.asked[0]).toMatch(/Claude gave no reason/)
  })
  test('the code is shown before the second question', async ($, on) => {
    const w = world(on, { answers: ['Show me the code first', 'Keep it out'] })
    expect((await edit($, 'src/other.ts')).deny).toMatch(/keep it out/)
    expect(w.asked[1]).toMatch(/- o\n\+ n/)
  })
  test('a link inside the plan that leads out is judged by where it leads', async ($, on) => {
    world(on, { links: { [`${ROOT}/src/auth.ts`]: `${ROOT}/src/other.ts` } })
    expect((await edit($, 'src/auth.ts')).deny).toMatch(/src\/other\.ts/)
  })
  test('.. cannot walk out of the plan', async ($, on) => {
    world(on)
    expect((await edit($, 'src/auth.ts/../../src/other.ts')).deny).toMatch(/other\.ts/)
  })
  test('with the fence off nothing is asked', async ($, on) => {
    const w = world(on, { store: {} })
    expect((await edit($, 'src/other.ts')).deny).toBe(undefined)
    expect(w.asked).toEqual([])
  })
  test('a fence from before the plan file was dropped still holds', async ($, on) => {
    const w = world(on, { store: { [KEY]: { ...record(), text: '{ "the": "file" }' } }, answers: ['Add this to the plan'] })
    w.files['src/third.ts'] = w.committed['src/third.ts'] = 't'
    expect((await edit($, 'src/auth.ts')).deny).toBe(undefined)
    expect((await bash($, 'echo x > src/auth.ts')).deny).toBe(undefined)
    expect(w.asked).toEqual([])
    expect((await edit($, 'src/other.ts')).deny).toBe(undefined)
    expect(w.asked.length).toBe(1)
    expect((await edit($, 'src/third.ts')).deny).toMatch(/outside the approved plan/)
  })
  test('a plan file left from an earlier version is a file like any other', async ($, on) => {
    const old = { '.wayfence/plan.json': '{}' }
    const w = world(on, { files: { ...old, 'src/auth.ts': 'a' }, committed: { ...old, 'src/auth.ts': 'a' } })
    expect((await edit($, '.wayfence/plan.json')).deny).toMatch(/outside the approved plan/)
    expect((await bash($, 'echo x > .wayfence/plan.json')).deny).toMatch(/not accepted/)
    expect((await edit($, 'src/auth.ts')).deny).toBe(undefined)
    expect(w.asked.length).toBe(2)
  })
  test('/fence off, on and done change only what Wayfence remembers', async ($, on) => {
    const w = world(on)
    const fence = async (args: string) => ((await $.command.run({ command: 'fence', args } as never)) as { text?: string }).text ?? ''
    expect(await fence('status')).toMatch(/on for "login"[^]*src\/auth\.ts/)
    await fence('off')
    expect((await edit($, 'src/other.ts')).deny).toBe(undefined)
    await fence('on')
    expect((await edit($, 'src/other.ts')).deny).toMatch(/outside the approved plan/)
    expect(await fence('done')).toMatch(/done and the fence is off/)
    expect(kept(w).plan.state).toBe('done')
    expect(await fence('on')).toMatch(/no approved plan/)
    expect(Object.keys(w.files)).toEqual(['src/auth.ts', 'src/other.ts'])
  })
  test('a broken store refuses, it does not let through', async ($, on) => {
    const w = world(on)
    w.isStoreBroken = true
    expect(typeof (await edit($, 'src/auth.ts')).deny).toBe('string')
    expect(w.ran).toEqual([])
  })
  test('a path that cannot be placed is refused', async ($, on) => {
    const w = world(on, { answers: ['Allow this file'] })
    expect((await $.tool.call({ tool: 'Write', file_path: '~/x.ts', content: 'x' })).deny).toMatch(/cannot tell where/)
    expect(w.ran).toEqual([])
  })
})

describe('approving', () => {
  const offer = ($: Engine, files: string[], name = 'login') =>
    $.tool.call({
      tool: 'mcp__wayfence__propose_plan', name, task: name,
      boxes: [{ id: 'auth', label: 'Auth', files }], arrows: [],
      changes: [{ box: 'auth', kind: 'change', files, why: 'faster' }],
    } as never)
  const props = { title: 'Wayfence', isFocused: true, bodyColumns: 70, placement: 'dock', scroll: { offset: 0, bodyRows: 30 }, view: {} }
  const pane = ($: Engine) => $.ui.mount({ plugin: 'wayfence', component: 'Pane', requestId: 'wayfence', surface: 'terminal', props } as never)
  const beneath = (on: On) => {
    on('ui.open', () => ({ value: { isPlaced: true } }) as never)
    on('ui.focus', { plugin: '*' } as never, () => ({}) as never)
    on('ui.toast', () => ({ value: undefined }) as never)
    on('prompt.submit', (_, e) => ({ text: e.text }) as never)
  }

  test('a change that was asked for is not lost by approving too early', async ($, on) => {
    const w = world(on, { store: {}, answers: ['Wait for the new version'] })
    beneath(on)
    await offer($, ['src/auth.ts'])
    const ui = await pane($)
    await ui.press({ key: 'edit' })
    await ui.input({ key: 'say', text: 'other.ts too', kind: 'submit' })
    await ui.press({ key: 'approve' })
    expect(w.asked[0]).toMatch(/other\.ts too/)
    expect(w.store.has(KEY)).toBe(false)
    // The new version clears it, and approves without a question.
    await offer($, ['src/auth.ts', 'src/other.ts'])
    await ui.press({ key: 'approve' })
    expect(w.asked.length).toBe(1)
    expect(allowed(w)).toEqual(['src/auth.ts', 'src/other.ts'])
    // Nothing for the person to commit, ignore or lose.
    expect(Object.keys(w.files)).toEqual(['src/auth.ts', 'src/other.ts'])
    await ui.unmount()
  })
  test('a new plan takes the place of the old one without a question', async ($, on) => {
    const w = world(on)
    beneath(on)
    await offer($, ['src/other.ts'], 'other')
    // Until it is approved, the old fence stands.
    expect((await edit($, 'src/other.ts')).deny).toMatch(/outside the approved plan "login"/)
    const ui = await pane($)
    await ui.press({ key: 'approve' })
    expect(w.asked.length).toBe(1)
    expect(kept(w).plan.name).toBe('other')
    expect((await edit($, 'src/other.ts')).deny).toBe(undefined)
    expect((await edit($, 'src/auth.ts')).deny).toMatch(/outside the approved plan "other"/)
    await ui.unmount()
  })
})

describe('commands', () => {
  test('one that changes nothing is left alone', async ($, on) => {
    const w = world(on)
    expect((await bash($, 'true')).deny).toBe(undefined)
    expect(w.asked).toEqual([])
  })
  test('one that writes inside the plan is left alone', async ($, on) => {
    const w = world(on)
    expect((await bash($, 'echo x > src/auth.ts')).deny).toBe(undefined)
    expect(w.asked).toEqual([])
  })
  test('the map marks the planned file it changed as done', async ($, on) => {
    world(on)
    on('ui.open', () => ({ value: { isPlaced: true } }) as never)
    const boxes = [{ id: 'auth', label: 'Auth', files: ['src/auth.ts'] }, { id: 'other', label: 'Other', files: ['src/other.ts'] }]
    const drawn = await $.tool.call({ tool: 'mcp__wayfence__draw_map', title: 'login', boxes, arrows: [] })
    expect(drawn.deny).toBe(undefined)
    await bash($, 'echo x > src/auth.ts')
    const props = { title: 'Wayfence', isFocused: false, bodyColumns: 70, placement: 'dock', scroll: { offset: 0, bodyRows: 30 }, view: {} }
    const ui = await $.ui.mount({ plugin: 'wayfence', component: 'Pane', requestId: 'wayfence', surface: 'terminal', props } as never)
    expect((await ui.findAll({ type: 'Text' })).map(one => one.text).join('\n')).toMatch(/Auth [^]* done [^]*Other (?![^]* done )/)
    // Only the title and the drawing may be cut; the words below it wrap.
    const isCut = (await ui.findAll({ type: 'Text', text: /Wayfence could not find/ })).some(one => JSON.stringify(one).includes('truncate'))
    expect(isCut).toBe(false)
    await ui.unmount()
  })
  test('one that writes outside is caught, and nothing is undone unasked', async ($, on) => {
    const w = world(on)
    expect((await bash($, 'echo x > src/other.ts')).deny).toMatch(/src\/other\.ts.*not accepted/)
    expect(w.files['src/other.ts']).toBe('x')
  })
  test('put back returns the file and removes a new one', async ($, on) => {
    const w = world(on, { answers: ['Put it back', 'Put it back'] })
    await bash($, 'echo x > src/other.ts')
    expect(w.files['src/other.ts']).toBe('o')
    await bash($, 'echo x > made.ts')
    expect('made.ts' in w.files).toBe(false)
  })
  test('work that was not committed before is never put back over', async ($, on) => {
    const w = world(on, { answers: ['Put it back'] })
    w.files['src/other.ts'] = 'my work'
    expect((await bash($, 'echo x > src/other.ts')).deny).toMatch(/other\.ts/)
    expect(w.files['src/other.ts']).toBe('x')
    expect(w.asked[0]).toMatch(/cannot put it back/)
  })
  test('when git breaks before, the command does not run', async ($, on) => {
    const w = world(on)
    await bash($, 'true')
    w.isGitBroken = true
    expect((await bash($, 'true')).deny).toMatch(/could not check/)
    expect(w.ran.length).toBe(1)
  })
  test('when git breaks after, the result is held back', async ($, on) => {
    world(on)
    expect((await bash($, 'break it')).deny).toMatch(/already run/)
  })
  test('looking is never held up, even by a broken fence', async ($, on) => {
    world(on, { isStoreBroken: true })
    expect((await $.tool.call({ tool: 'Read', file_path: `${ROOT}/src/other.ts` })).deny).toBe(undefined)
  })
})

describe('before a command runs', () => {
  const check = ($: Engine, command: string, isReadOnly: boolean) =>
    $.tool.check({ tool: 'Bash', input: { command }, isReadOnly } as never)
  const allow = (on: On) => on('tool.check', () => ({ decision: 'allow' }))

  test('strict mode asks about all but looking', { options: { strict: true } }, async ($, on) => {
    world(on); allow(on)
    expect((await check($, 'npm i', false)).decision).toBe('ask')
    expect((await check($, 'ls', true)).decision).toBe('allow')
  })
  test('without strict mode a repo with git is not asked about', async ($, on) => {
    world(on); allow(on)
    expect((await check($, 'npm i', false)).decision).toBe('allow')
  })
  test('without git every command that can write asks', async ($, on) => {
    world(on, { isGitBroken: true }); allow(on)
    expect((await check($, 'npm i', false)).decision).toBe('ask')
    expect((await check($, 'ls', true)).decision).toBe('allow')
  })
  test('with no fence nothing is asked', { options: { strict: true } }, async ($, on) => {
    world(on, { store: {} }); allow(on)
    expect((await check($, 'npm i', false)).decision).toBe('allow')
  })
  test('a broken fence refuses the command', async ($, on) => {
    world(on, { isStoreBroken: true }); allow(on)
    expect((await check($, 'npm i', false)).decision).toBe('deny')
  })
})
