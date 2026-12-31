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
  /** What You Are Here remembers between sessions. */
  store: Map<string, unknown>
  /** What Claude says when asked why; `undefined` is no answer. */
  reason?: string
  prompts: string[]
  /** On a Mac, and the variables a command starts with. */
  isMac: boolean
  env: Record<string, string>
  shells: Record<string, string>[]
  sandbox?: { enabled: boolean }
}

/** A small folder and a small git beneath the mod, which hears the rest. */
const world = (on: On, { store: kept, ...start }: Partial<Omit<World, 'store'>> & { store?: Record<string, unknown> } = {}): World => {
  const store = new Map(Object.entries(kept ?? { [KEY]: record() }))
  const w: World = {
    store,
    files: { 'src/auth.ts': 'a', 'src/other.ts': 'o' },
    committed: { 'src/auth.ts': 'a', 'src/other.ts': 'o' },
    links: {}, answers: [], asked: [], ran: [], isGitBroken: false, isStoreBroken: false, prompts: [],
    isMac: true, env: {}, shells: [], ...start,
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
  on('fs.exists', (_, e) => ({ value: e.path === '/usr/bin/sandbox-exec' ? w.isMac : rel(resolve(e.path)) in w.files || isFolder(e.path) }))
  on('fs.read', (_, e) => {
    const text = w.files[rel(e.path)]
    if (text === undefined) throw new Error(`read ${e.path} failed: ENOENT`)

    return { value: text }
  })
  // No `fs.write` here on purpose: You Are Here puts nothing in the repo, and a try fails the test.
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
    if (args[0] === 'ls-files') return out(args.includes('-oi') ? '' : Object.keys(w.files).map(f => `${f}\0`).join(''))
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
  on('env.get', (_, e) => ({ value: w.env[e.name] }))
  on('env.set', (_, e) => {
    if (e.value === undefined) delete w.env[e.name]
    else w.env[e.name] = e.value

    return { value: {} } as never
  })
  on('settings.read', () => ({ value: w.sandbox === undefined ? {} : { sandbox: w.sandbox } }) as never)
  // The shell: `echo x > file` and `break` get past any block, as git or a program already running can. `try file` does not.
  on('tool.run', { tool: 'Bash' }, (_, e) => {
    const { command } = e as unknown as { command: string }
    w.ran.push('Bash')
    w.shells.push({ ...w.env })
    const [, file] = /^try (.*)/.exec(command) ?? []
    const rules = w.env.YOUAREHERE_PROFILE ?? ''
    if (file !== undefined && rules.includes(`"${ROOT}/${file}"`))
      return { isError: true as const, result: '', text: `Exit code 1\nzsh:1: operation not permitted: ${file}` } as never
    const [, named] = /^(?:grep|despite) (.*)/.exec(command) ?? []
    if (named !== undefined) return { result: {}, text: `rm: ${named}: Operation not permitted` } as never
    const [, passed] = /^echo x >> (\S+); echo done$/.exec(command) ?? []
    if (passed !== undefined && rules.includes(`"${ROOT}/${passed}"`)) return { result: {}, text: `(eval):1: operation not permitted: ${passed}\ndone` } as never
    const written = file ?? (command.startsWith('echo ') ? command.split('> ')[1] : undefined)
    if (written !== undefined) w.files[written] = 'x'
    if (command.startsWith('break')) w.isGitBroken = true

    return { result: {}, text: 'ran', ...(command === 'ls' ? { isReadOnly: true } : {}) } as never
  })
  on('tool.call', (_, e) => {
    w.ran.push((e as unknown as { tool: string }).tool)

    return { result: {}, text: 'ran' }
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
  test('Claude is told what a yes was for', async ($, on) => {
    const w = world(on, { answers: ['Add this to the plan', 'Allow this file'] })
    w.files['/w/notes.md'] = 'n'
    expect((await edit($, 'src/other.ts')).context?.join()).toMatch(/added src\/other\.ts to the plan/)
    const out = await $.tool.call({ tool: 'Write', file_path: '/w/notes.md', content: 'x' })
    expect(out.context?.join()).toMatch(/allowed \/w\/notes\.md[^]*not part of the plan/)
    // A file that was in the plan from the start needs no words.
    expect((await edit($, 'src/auth.ts')).context).toBe(undefined)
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
    const old = { '.youarehere/plan.json': '{}' }
    const w = world(on, { files: { ...old, 'src/auth.ts': 'a' }, committed: { ...old, 'src/auth.ts': 'a' } })
    expect((await edit($, '.youarehere/plan.json')).deny).toMatch(/outside the approved plan/)
    expect((await bash($, 'echo x > .youarehere/plan.json')).deny).toMatch(/not accepted/)
    expect((await edit($, 'src/auth.ts')).deny).toBe(undefined)
    expect(w.asked.length).toBe(2)
  })
  test('a no is told to Claude as one that outlasts the fence', async ($, on) => {
    const w = world(on, { answers: ['Keep it out', 'Put it back', 'Later, first the tests'] })
    const stands = /also when the fence is off[^]*unless the person asks for it/
    expect((await edit($, 'src/other.ts')).deny).toMatch(stands)
    expect((await bash($, 'echo x > src/other.ts')).deny).toMatch(stands)
    // Their own words say how long they hold.
    expect((await edit($, 'src/other.ts')).deny).not.toMatch(stands)
    // And nobody there is a no as well.
    expect((await edit($, 'src/other.ts')).deny).toMatch(stands)
    expect(w.files['src/other.ts']).toBe('o')
  })
  test('/fence off, on and done change only what You Are Here remembers', async ($, on) => {
    const w = world(on)
    const fence = async (args: string) => ((await $.command.run({ command: 'fence', args } as never)) as { text?: string }).text ?? ''
    expect(await fence('status')).toMatch(/on for "login"[^]*src\/auth\.ts/)
    // Claude reads this answer too, so it must not sound like a yes.
    expect(await fence('off')).toMatch(/fence is off[^]*not a yes to anything kept out/)
    expect((await edit($, 'src/other.ts')).deny).toBe(undefined)
    await fence('on')
    expect((await edit($, 'src/other.ts')).deny).toMatch(/outside the approved plan/)
    expect(await fence('done')).toMatch(/done and the fence is off[^]*not a yes to anything kept out/)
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
      tool: 'mcp__youarehere__propose_plan', name, task: name,
      boxes: [{ id: 'auth', label: 'Auth', files }], arrows: [],
      changes: [{ box: 'auth', kind: 'change', files, why: 'faster' }],
    } as never)
  const props = { title: 'You Are Here', isFocused: true, bodyColumns: 70, placement: 'dock', scroll: { offset: 0, bodyRows: 30 }, view: {} }
  const pane = ($: Engine) => $.ui.mount({ plugin: 'youarehere', component: 'Pane', requestId: 'youarehere', surface: 'terminal', props } as never)
  const beneath = (on: On) => {
    on('ui.open', () => ({ value: { isPlaced: true } }) as never)
    on('ui.focus', { plugin: '*' } as never, () => ({}) as never)
    on('ui.toast', () => ({ value: undefined }) as never)
    on('prompt.submit', (_, e) => ({ text: e.text }) as never)
    on('turn.start', (_, e) => ({ turnId: e.turnId }) as never)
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
    const ui = await pane($)
    await ui.press({ key: 'approve' })
    expect(w.asked.length).toBe(0)
    expect(kept(w).plan.name).toBe('other')
    expect((await edit($, 'src/other.ts')).deny).toBe(undefined)
    expect((await edit($, 'src/auth.ts')).deny).toMatch(/outside the approved plan "other"/)
    await ui.unmount()
  })

  // A yes typed in the chat: Claude starts to work while the plan still waits.
  const YES = 'Approve the plan and go on'
  const told = (ran: { context?: readonly string[] }) => (ran.context ?? []).join('\n')
  const start = async ($: Engine, on: On, more: Parameters<typeof world>[1] = {}, files = ['src/auth.ts']) => {
    const w = world(on, { store: {}, ...more })
    beneath(on)
    on('tool.check', () => ({ decision: 'allow' }))
    await offer($, files)

    return w
  }
  test('the first edit asks for the approval, and a yes puts the fence on', async ($, on) => {
    const w = await start($, on, { answers: [YES] })
    const ran = await edit($, 'src/auth.ts')
    expect(w.asked[0]).toMatch(/"login" is not approved[^]*change src\/auth\.ts[^]*1 file: src\/auth\.ts/)
    expect(ran.deny).toBe(undefined)
    expect(told(ran)).toMatch(/approved the plan "login"[^]*src\/auth\.ts/)
    expect(kept(w).isOn).toBe(true)
    await edit($, 'src/auth.ts')
    expect(w.asked.length).toBe(1)
  })
  test('a yes to the plan is no yes to a file outside it', async ($, on) => {
    const w = await start($, on, { answers: [YES, 'Keep it out'] })
    const ran = await edit($, 'src/other.ts')
    expect(ran.deny).toMatch(/approved the plan "login"[^]*src\/other\.ts is outside the approved plan/)
    expect(w.ran).toEqual([])
    expect(kept(w).isOn).toBe(true)
  })
  test('a command that can write asks too, and is checked after a yes', async ($, on) => {
    const w = await start($, on, { answers: [YES, 'Put it back'] })
    const ran = await bash($, 'echo x > src/other.ts')
    expect(w.asked[0]).toMatch(/run a command that can change files: echo x > src\/other\.ts/)
    expect(w.asked[1]).toMatch(/changed a file outside the plan "login"/)
    expect(ran.deny).toMatch(/approved the plan "login"/)
    expect(w.files['src/other.ts']).toBe('o')
  })
  test('keep waiting refuses the rest of the turn without asking again, and the next turn asks', async ($, on) => {
    const w = await start($, on, { answers: ['Keep waiting', 'Keep waiting'] })
    expect((await edit($, 'src/auth.ts')).deny).toMatch(/keep waiting/)
    expect((await bash($, 'echo x > src/auth.ts')).text).toMatch(/keep waiting/)
    expect(w.asked.length).toBe(1)
    await $.turn.start({ turnId: 't2' } as never)
    expect((await edit($, 'src/auth.ts')).deny).toMatch(/keep waiting/)
    expect(w.asked.length).toBe(2)
    expect(w.ran).toEqual([])
    expect(w.store.has(KEY)).toBe(false)
  })
  test('nobody there is a no, and own words are passed on', async ($, on) => {
    const w = await start($, on, { answers: ['only the webhook file please'] })
    expect((await edit($, 'src/auth.ts')).deny).toMatch(/only the webhook file please/)
    expect((await edit($, 'src/auth.ts')).deny).toMatch(/nobody said yes/)
    expect(w.ran).toEqual([])
  })
  test('without the plan Claude goes on, and is not asked about it again', async ($, on) => {
    const w = await start($, on, { answers: ['Go on without the plan'] })
    const ran = await edit($, 'src/other.ts')
    expect(ran.deny).toBe(undefined)
    expect(told(ran)).toMatch(/dropped the plan "login"/)
    await edit($, 'src/auth.ts')
    await bash($, 'echo x > src/auth.ts')
    expect(w.asked.length).toBe(1)
    const ui = await pane($)
    expect((await ui.findAll({ type: 'Text' })).map(one => one.text).join()).toMatch(/dropped/)
    expect((await ui.findAll({ type: 'Button' })).some(one => one.key === 'approve')).toBe(false)
    await ui.unmount()
  })
  test('an older fence stays when the new plan is dropped', async ($, on) => {
    const w = await start($, on, { store: { [KEY]: record() }, answers: ['Go on without the plan', 'Keep it out'] }, ['src/other.ts'])
    expect((await edit($, 'src/other.ts')).deny).toMatch(/outside the approved plan "login"/)
    expect(w.asked.length).toBe(2)
  })
  test('another map on screen does not make the plan go away', async ($, on) => {
    const w = await start($, on, { answers: [YES] })
    await $.tool.call({ tool: 'mcp__youarehere__draw_map', title: 'how', boxes: [{ id: 'x', label: 'X' }], arrows: [] } as never)
    expect((await edit($, 'src/auth.ts')).deny).toBe(undefined)
    expect(w.asked.length).toBe(1)
    expect(kept(w).isOn).toBe(true)
  })
  test('looking, files outside the repo and calls of other servers are not held up', async ($, on) => {
    const w = await start($, on)
    w.files['/w/notes.md'] = 'n'
    await $.tool.call({ tool: 'Read', file_path: `${ROOT}/src/auth.ts` })
    await $.tool.call({ tool: 'Write', file_path: '/w/notes.md', content: 'x' })
    await $.tool.check({ tool: 'Bash', input: { command: 'ls' }, tool_use_id: 'a', isReadOnly: true } as never)
    await $.tool.check({ tool: 'mcp__docs__find', input: {}, tool_use_id: 'b' } as never)
    // Another mod only wants to know: the person is not asked.
    await $.tool.check({ tool: 'Bash', input: { command: 'npm i' } } as never)
    expect(w.asked).toEqual([])
  })
  test('a long plan is named by whole paths, and the map has the rest', async ($, on) => {
    const files = Array.from({ length: 12 }, (_, i) => `src/a-rather-long-folder-name/part-${i + 1}.ts`)
    const w = await start($, on, { files: Object.fromEntries(['src/auth.ts', ...files].map(file => [file, 'a'])), answers: ['Keep waiting'] }, files)
    await edit($, files[0]!)
    expect(w.asked[0]).toMatch(/12 files: [^]*part-8\.ts and 4 more\. All of them are on the map\./)
  })
  test('a call beside an open question is told to come back', async ($, on) => {
    const w = await start($, on, { answers: [YES] })
    const both = await Promise.all([edit($, 'src/auth.ts'), edit($, 'src/auth.ts')])
    expect(w.asked.length).toBe(1)
    expect(both.map(one => one.deny).filter(one => one !== undefined).every(one => /again in a moment/.test(one!))).toBe(true)
    expect(both.filter(one => one.deny === undefined).length > 0).toBe(true)
  })
  test('a change that was asked for is named in the question', async ($, on) => {
    const w = await start($, on, { answers: ['Keep waiting'] })
    const ui = await pane($)
    await ui.press({ key: 'edit' })
    await ui.input({ key: 'say', text: 'other.ts too', kind: 'submit' })
    await edit($, 'src/auth.ts')
    expect(w.asked[0]).toMatch(/other\.ts too[^]*version from before/)
    await ui.unmount()
  })
  test('/fence off drops a waiting plan, so nobody is stuck', async ($, on) => {
    const w = await start($, on)
    const off = async () => ((await $.command.run({ command: 'fence', args: 'off' } as never)) as { text: string }).text
    expect(await off()).toMatch(/"login" is dropped/)
    expect((await edit($, 'src/other.ts')).deny).toBe(undefined)
    expect(w.asked).toEqual([])
    expect(await off()).toMatch(/already off/)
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
    const drawn = await $.tool.call({ tool: 'mcp__youarehere__draw_map', title: 'login', boxes, arrows: [] })
    expect(drawn.deny).toBe(undefined)
    await bash($, 'echo x > src/auth.ts')
    const props = { title: 'You Are Here', isFocused: false, bodyColumns: 70, placement: 'dock', scroll: { offset: 0, bodyRows: 30 }, view: {} }
    const ui = await $.ui.mount({ plugin: 'youarehere', component: 'Pane', requestId: 'youarehere', surface: 'terminal', props } as never)
    expect((await ui.findAll({ type: 'Text' })).map(one => one.text).join('\n')).toMatch(/Auth [^]* done [^]*Other (?![^]* done )/)
    // Only the title and the drawing may be cut; the words below it wrap.
    const isCut = (await ui.findAll({ type: 'Text', text: /You Are Here could not find/ })).some(one => JSON.stringify(one).includes('truncate'))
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

describe('a command under the block', () => {
  const PREFIX = 'CLAUDE_CODE_SHELL_PREFIX'
  test('it runs under the rules, and the variables are gone afterwards', async ($, on) => {
    const w = world(on)
    expect((await bash($, 'try src/auth.ts')).deny).toBe(undefined)
    expect(w.shells[0]?.[PREFIX]).toMatch(/\/bin\/fenced-shell$/)
    expect(w.shells[0]?.YOUAREHERE_PROFILE).toMatch(/src\/other\.ts/)
    expect(w.env).toEqual({})
    expect(w.asked).toEqual([])
  })
  test('a refused file is asked about, with the reason, and stays as it was', async ($, on) => {
    const w = world(on, { answers: ['Keep it out'], reason: 'It holds the limit.' })
    expect((await bash($, 'try src/other.ts')).deny).toMatch(/src\/other\.ts/)
    expect(w.asked.length).toBe(1)
    expect(w.asked[0]).toMatch(/stopped it, so the file is as before[^]*It holds the limit\./)
    expect(w.files['src/other.ts']).toBe('o')
    expect(allowed(w)).toEqual(['src/auth.ts'])
  })
  test('added to the plan, Claude is told to run it again, and then it works', async ($, on) => {
    const w = world(on, { answers: ['Add this to the plan'] })
    const ran = await bash($, 'try src/other.ts')
    expect(ran.deny).toBe(undefined)
    expect((ran.context ?? []).join()).toMatch(/Run the command again/)
    expect(allowed(w)).toEqual(['src/auth.ts', 'src/other.ts'])
    await bash($, 'try src/other.ts')
    expect(w.files['src/other.ts']).toBe('x')
    expect(w.asked.length).toBe(1)
  })
  test('two at once both run under the rules', async ($, on) => {
    const w = world(on)
    await Promise.all([bash($, 'try src/auth.ts'), bash($, 'try src/auth.ts'), bash($, 'try src/auth.ts')])
    expect(w.shells.map(one => PREFIX in one)).toEqual([true, true, true])
    expect(w.env).toEqual({})
  })
  test('looking at code that speaks of a refusal asks nothing', async ($, on) => {
    const w = world(on)
    expect((await bash($, 'grep src/other.ts')).deny).toBe(undefined)
    expect(w.asked).toEqual([])
  })
  test('a command that went on after a refusal keeps its result, and Claude is told', async ($, on) => {
    const w = world(on)
    const ran = await bash($, 'despite src/other.ts')
    expect(ran.deny).toBe(undefined)
    expect((ran.context ?? []).join()).toMatch(/may have stopped a write to src\/other\.ts/)
    expect(w.asked).toEqual([])
  })
  test('a write that was stopped in a command that ends well is asked about too', async ($, on) => {
    const w = world(on, { answers: ['Keep it out'] })
    const ran = await bash($, 'echo x >> src/other.ts; echo done')
    expect(w.asked.length).toBe(1)
    expect(w.asked[0]).toMatch(/src\/other\.ts/)
    expect(ran.deny).toMatch(/outside the approved plan/)
  })
  test('with the fence off there is no block', async ($, on) => {
    const w = world(on, { store: { [KEY]: { ...record(), isOn: false } } })
    await bash($, 'try src/other.ts')
    expect(w.shells).toEqual([{}])
  })
  test('where it cannot stand the command runs, and the check afterwards still catches it', async ($, on) => {
    const w = world(on, { isMac: false })
    expect((await bash($, 'try src/other.ts')).deny).toMatch(/src\/other\.ts/)
    w.isMac = true
    w.sandbox = { enabled: true }
    await bash($, 'try src/auth.ts')
    expect(w.shells).toEqual([{}, {}])
  })
  test("the person's own prefix is never replaced", async ($, on) => {
    const w = world(on, { env: { [PREFIX]: '/my/wrap' } })
    await bash($, 'try src/auth.ts')
    expect(w.shells).toEqual([{ [PREFIX]: '/my/wrap' }])
    expect(w.env).toEqual({ [PREFIX]: '/my/wrap' })
  })
  test('it can be turned off', { options: { block: false } }, async ($, on) => {
    const w = world(on)
    await bash($, 'try src/auth.ts')
    expect(w.shells).toEqual([{}])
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
