import { describe, expect, test, type Engine } from 'claude-code/testing'
import type { On } from 'claude-code'

import { readFunctions } from '../hooks/map/code'
import { recording } from '../hooks/run/command'
import { fromGo, fromIstanbul, fromPython, fromV8, together, type Cover } from '../hooks/run/cover'
import { marksOf } from '../hooks/run/marks'
import { binsOf, commandFor, fetched, namesOf, testsIn } from '../hooks/run/suggest'
import type { WayMap } from '../types'

const run = (command: string, scripts: Record<string, string> = {}, files = ['src/pay.ts']) => {
  const made = recording(command, scripts, '/tmp/x', files)

  return 'error' in made ? made.error : made.command
}

describe('the command', () => {
  test('is the one the person typed, with what makes its tool count', () => {
    expect(run('npx jest src/a.test.ts')).toMatch(/^npx jest src\/a\.test\.ts '--coverage' .*'--coverageDirectory=\/tmp\/x' .*'--collectCoverageFrom=\*\*\/pay\.ts'$/)
    expect(run('npm test', { test: 'jest' })).toMatch(/^npm test -- '--coverage'/)
    expect(run('npm test -- src/a.test.ts', { test: 'tsc && jest' })).toMatch(/^npm test -- src\/a\.test\.ts '--coverage'/)
    expect(run('yarn unit', { unit: 'NODE_ENV=test jest' })).toMatch(/^yarn unit '--coverage'/)
    expect(run('npx vitest run a')).toMatch(/^npx vitest run a '--coverage\.enabled=true'/)
    expect(run('go test ./pay -run TestCharge')).toMatch(/^go test '-coverprofile=\/tmp\/x\/go\.out' .* \.\/pay -run TestCharge$/)
    expect(run('python3 -m pytest tests')).toMatch(/^python3 -m pytest tests '--cov=\.'/)
  })
  test('Node needs no more than a place to write to, and pytest writes nothing into the repo', () => {
    expect(recording('node --test a.js', {}, '/tmp/x', [])).toEqual({ runner: 'node', command: 'node --test a.js', env: { CI: 'true', NODE_V8_COVERAGE: '/tmp/x' } })
    expect((recording('pytest', {}, '/tmp/x', []) as { env: Record<string, string> }).env.COVERAGE_FILE).toBe('/tmp/x/.coverage')
  })
  test('one it does not know, or more than one, is not run', () => {
    expect(run('cargo test')).toMatch(/does not know the test tool/)
    expect(run('npm test', { test: 'nx test' })).toMatch(/the script "test": nx test/)
    expect(run('npm run nothing')).toMatch(/does not know/)
    expect(run('npx jest | tee log')).toMatch(/one test command alone/)
    expect(run('npx jest && rm -rf x')).toMatch(/one test command alone/)
    // A name with brackets is no pattern.
    expect(run('npx jest', {}, ['app/[id].ts'])).toMatch(/\*\*\/\?id\?\.ts/)
  })
})

const calls = (cover: Cover | undefined, path: string, source: string) => readFunctions(path, source)!.map(one => cover!.calls(one))

// Real reports, of `node --test`, `go test`, pytest-cov 7.18, Jest 29 and Vitest 5.1.
const JS = 'const add = (a, b) => a + b\nfunction unused() { return 1 }\nfunction pick(x) {\n  if (x) {\n    return add(1, 2)\n  }\n  return 0\n}\nmodule.exports = { pick, unused }\n'
const V8 = [
  { functionName: '', ranges: [{ startOffset: 0, endOffset: 161, count: 1 }], isBlockCoverage: true },
  { functionName: 'add', ranges: [{ startOffset: 12, endOffset: 27, count: 2 }], isBlockCoverage: true },
  { functionName: 'unused', ranges: [{ startOffset: 28, endOffset: 58, count: 0 }], isBlockCoverage: false },
  { functionName: 'pick', ranges: [{ startOffset: 59, endOffset: 126, count: 2 }, { startOffset: 113, endOffset: 125, count: 0 }], isBlockCoverage: true },
]
const GO = 'package pay\n\ntype Shop struct{ total int }\n\nfunc (s *Shop) Charge(n int) int {\n\tif n < 0 {\n\t\treturn refund(n)\n\t}\n\ts.total += n\n\treturn s.total\n}\n\nfunc refund(n int) int { return -n }\n\nfunc unused() int { return 1 }\n'
const GO_OUT = 'mode: count\nexample.com/shop/pay/pay.go:6.2,6.11 1 2\nexample.com/shop/pay/pay.go:7.3,8.1 1 0\nexample.com/shop/pay/pay.go:9.2,10.16 2 2\nexample.com/shop/pay/pay.go:13.26,13.37 1 0\nexample.com/shop/pay/pay.go:15.21,15.31 1 0\n'
const PY = '"""Paying."""\n\n\nclass Shop:\n    size = 1\n\n    def charge(self, n):\n        """Takes money."""\n        if n < 0:\n            return refund(n)\n        return n\n\n\ndef refund(n):\n    return -n\n\n\none = lambda x: x\n'
const TS = "import * as jwt from 'jsonwebtoken';\n\nconst generateToken = (id: number): string =>\n  jwt.sign({ user: { id } }, process.env.JWT_SECRET || 'superSecret', {\n    expiresIn: '60d',\n  });\n\nexport default generateToken;\n"
const at = (line: number, column: number) => ({ line, column })
const JEST = {
  fnMap: { 0: { name: '(anonymous_0)', decl: { start: at(3, 22), end: at(3, 22) }, loc: { start: at(4, 2), end: at(6, 4) } } }, f: { 0: 3 },
  statementMap: { 0: { start: at(1, 0), end: at(1, 36) }, 1: { start: at(3, 22), end: at(6, 4) }, 2: { start: at(4, 2), end: at(6, 4) }, 3: { start: at(8, 0), end: at(8, 29) } }, s: { 0: 1, 1: 1, 2: 3, 3: 1 },
}

const VT = 'type Money = { amount: number }\n\nexport const charge = (money: Money): number => {\n  if (money.amount < 0) {\n    return refund(money)\n  }\n  return money.amount\n}\n\nexport function refund(money: Money): number { return -money.amount }\n\nexport const unused = (): number => 1\n'
const VITEST = {
  fnMap: {
    0: { name: '(anonymous_0)', decl: { start: at(3, 13), end: at(3, 23) }, loc: { start: at(3, 48), end: { line: 8, column: null } } },
    1: { name: 'refund', decl: { start: at(10, 16), end: at(10, 22) }, loc: { start: at(10, 45), end: { line: 10, column: null } } },
    2: { name: '(anonymous_2)', decl: { start: at(12, 13), end: at(12, 36) }, loc: { start: at(12, 36), end: { line: 12, column: null } } },
  }, f: { 0: 3, 1: 1, 2: 0 },
  statementMap: { 0: { start: at(3, 13), end: { line: 8, column: null } }, 1: { start: at(4, 2), end: { line: 6, column: null } }, 2: { start: at(5, 4), end: { line: 5, column: null } }, 3: { start: at(7, 2), end: { line: 7, column: null } } }, s: { 0: 1, 1: 3, 2: 1, 3: 2 },
}

describe('reading a report', () => {
  test('how often each function ran, in the words of each tool', () => {
    expect(calls(fromV8(V8, JS), 'a.js', JS)).toEqual([2, 0, 2])
    expect(calls(fromGo(GO_OUT, 'example.com/shop/pay/pay.go', GO), 'pay.go', GO)).toEqual([2, 0, 0])
    expect(calls(fromPython({ executed_lines: [4, 5, 7, 9, 11, 14, 18], missing_lines: [10, 15] }, PY), 'pay.py', PY)).toEqual([1, 0, undefined])
    expect(calls(fromIstanbul(JEST, TS), 'token.ts', TS)).toEqual([3])
    expect(calls(fromIstanbul(VITEST, VT), 'pay.ts', VT)).toEqual([3, 1, 0])
  })
  test('a line in a branch that was not taken did not run, though its function did', () => {
    const cover = fromV8(V8, JS)!
    expect([cover.at(JS.indexOf('add(1')), cover.at(JS.indexOf('return 0'))]).toEqual([2, 0])
    expect(fromGo(GO_OUT, 'example.com/shop/pay/pay.go', GO)!.at(GO.indexOf('return refund'))).toBe(0)
    expect(['return refund', 'return money'].map(text => fromIstanbul(VITEST, VT)!.at(VT.indexOf(text)))).toEqual([1, 2])
  })
  test('code that ran because its file was loaded, and code that was compiled on the way, say nothing', () => {
    expect(fromV8(V8, JS)!.at(JS.indexOf('module.exports'))).toBe(undefined)
    expect(fromV8([{ ranges: [{ startOffset: 0, endOffset: 900, count: 1 }] }], JS)).toBe(undefined)
    expect(fromGo(GO_OUT, 'example.com/shop/pay/pay2.go', GO)).toBe(undefined)
    expect(fromIstanbul(undefined, TS)).toBe(undefined)
  })
  test('TypeScript that Node ran itself keeps its places', () => {
    const url = 'file:///w/a.ts'
    const whole = JS.length + '\n\n//# sourceURL='.length + url.length
    const raw = [{ ranges: [{ startOffset: 0, endOffset: whole, count: 1 }] }, ...V8.slice(1)]
    expect(calls(fromV8(raw, JS, url), 'a.ts', JS)).toEqual([2, 0, 2])
    expect(fromV8(raw, JS, `${url}x`)).toBe(undefined)
  })
  test('Go lists a block once for each package that was tested, and files of one name are kept apart', () => {
    // As `go test -coverpkg=./... ./...` wrote it, with a package before it that calls nothing here.
    const none = GO_OUT.replace(/ \d+$/gm, ' 0').replace('mode: count\n', '')
    const other = 'example.com/shop/internal/pay/pay.go:6.2,6.11 1 9\n'
    const both = `mode: count\n${none}${other}${GO_OUT.replace('mode: count\n', '')}${none}`
    const cover = fromGo(both, 'example.com/shop/pay/pay.go', GO)!
    expect(calls(cover, 'pay.go', GO)).toEqual([2, 0, 0])
    expect(cover.at(GO.indexOf('s.total +='))).toBe(2)
  })
  test('several processes are added up', () => {
    const one = fromV8(V8, JS)!
    expect(calls(together([one, one]), 'a.js', JS)).toEqual([4, 0, 4])
  })
})

describe('the marks on a map', () => {
  const box = (id: string, line?: number, path = 'a.js') => ({ id, label: id, files: [path], status: 'checked' as const, ...(line === undefined ? {} : { ref: { path, line, symbol: id } }) })
  const map: WayMap = {
    version: 1, id: 'm', title: 't',
    boxes: [box('add', 1), box('unused', 2), box('pick', 3), box('inside', 5), box('exports', 9), box('file'), box('other', undefined, 'b.dart')],
    arrows: [
      { from: 'pick', to: 'add', ref: { path: 'a.js', line: 5, symbol: 'add' }, status: 'checked' },
      { from: 'pick', to: 'unused', ref: { path: 'a.js', line: 7, symbol: 'return' }, status: 'checked' },
      { from: 'exports', to: 'pick', ref: { path: 'a.js', line: 9, symbol: 'pick' }, status: 'checked' },
      { from: 'add', to: 'pick', status: 'guess' },
    ],
  }
  test('a box is its function, a line is the function around it, and what nobody counted is left out', () => {
    const marks = marksOf(map, new Map([['a.js', JS], ['b.dart', 'x']]), new Map([['a.js', fromV8(V8, JS)!]]), true)
    expect(marks.boxes).toEqual({
      add: { isRun: true, times: 2 }, unused: { isRun: false }, pick: { isRun: true, times: 2 }, inside: { isRun: true, times: 2 }, file: { isRun: true },
    })
    expect(marks.arrows).toEqual([true, false, null, null])
  })
  test('a class ran when one of its methods did, and a route is its handler', () => {
    const source = "class A {\n  one() { return 1 }\n  two() { return 2 }\n}\nrouter.get(\n  '/x',\n  (req) => {\n    go()\n  },\n)\n"
    const spans = readFunctions('a.js', source)!
    const counts = [0, 4, 7]
    const cover: Cover = { calls: one => counts[spans.findIndex(span => span.from === one.from)], at: () => undefined }
    const marks = marksOf({ ...map, arrows: [], boxes: [box('A', 1), box('router', 5)] }, new Map([['a.js', source]]), new Map([['a.js', cover]]), true)
    expect(marks.boxes).toEqual({ A: { isRun: true }, router: { isRun: true, times: 7 } })
  })
})

describe('in a session', () => {
  /** `installed` are the tools of the project, `idle` a run that reaches no code. */
  const world = (on: On, exitCode = 0, hasReport = true, { installed = ['jest'], isIdle = false, said = '1 failing' }: { installed?: string[]; isIdle?: boolean; said?: string } = {}) => {
    let resolve = () => {}
    const promise = new Promise<void>(done => { resolve = done })
    const w = { ran: [] as string[], removed: [] as string[], toasts: [] as string[], above: '', kept: undefined as unknown, over: { promise, resolve: () => resolve() } }
    const out = (stdout: string, code = 0) => ({ value: { exitCode: code, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } })
    on('clock.now', () => ({ value: 0 }))
    on('store.get', () => ({ value: w.kept, version: 0 }) as never)
    on('store.set', (_, e) => { if (e.key === 'maps') w.kept = e.value; return { value: { isSet: true } } as never })
    on('session.root', () => ({ value: '/w/repo' }))
    on('ui.status', () => ({ value: undefined }))
    on('ui.log', () => ({ value: undefined }))
    on('ui.toast', (_, e) => { w.toasts.push(e.text); return { value: undefined } })
    on('ui.open', () => ({ value: { isPlaced: true } }) as never)
    on('fs.exists', (_, e) => ({ value: !e.path.includes('/.bin/') || installed.some(tool => e.path === `/w/node_modules/.bin/${tool}`) }))
    on('fs.list', () => ({ value: hasReport ? [{ name: 'coverage-1.json', kind: 'file' }] : [] }) as never)
    on('fs.read', (_, e) => {
      if (e.path.endsWith('package.json')) return { value: JSON.stringify({ scripts: { 'test:a': 'node --test ./a.test.js', both: 'x && node --test b.test.js' } }) }
      if (e.path.endsWith('coverage-1.json') && isIdle) return { value: JSON.stringify({ result: [{ url: 'file:///w/repo/a.js', functions: V8.map(one => ({ ...one, ranges: one.ranges.map(range => ({ ...range, count: 0 })) })) }] }) }
      if (e.path.endsWith('coverage-1.json')) return { value: JSON.stringify({ result: [{ url: 'file:///w/repo/a.js', functions: w.above === '' ? V8 : V8.map(one => ({ ...one, ranges: one.ranges.map(range => ({ ...range, startOffset: one.functionName === '' ? 0 : range.startOffset + w.above.length, endOffset: range.endOffset + w.above.length })) })) }] }) }
      if (e.path.endsWith('a.js')) return { value: w.above + JS }
      throw new Error('ENOENT')
    })
    on('fs.stat', (_, e) => ({ value: { kind: e.path.endsWith('.js') ? 'file' : 'dir', size: 1, mtimeMs: 1, isLink: false, realPath: e.path } }))
    on('process.run', async (_, e) => {
      if (e.argv[0] === 'mktemp') return out('/tmp/rec\n')
      if (e.argv[0] === 'rm') { w.removed.push(e.argv.slice(1).join(' ')); return out('') }
      if (e.argv.includes('grep')) return out('b.test.js:core\na.test.js:core\na.test.js:core\nREADME.md:core\n')
      if (e.argv[0] !== '/bin/sh') return out('', 1)
      w.ran.push(e.argv[2]!)
      await w.over.promise

      return out(said, exitCode)
    })

    return w
  }
  const draw = ($: Engine, more = 'a.js') =>
    $.tool.call({ tool: 'mcp__youarehere__draw_map', title: 't', boxes: ['pick', 'unused'].map(id => ({ id, label: id.toUpperCase(), ref: { path: 'a.js', symbol: id }, files: ['a.js', more] })), arrows: [{ from: 'pick', to: 'unused', ref: { path: 'a.js', line: 5, symbol: 'add' } }] })
  const map = async ($: Engine, args: string) => ((await $.command.run({ command: 'map', args } as never)) as { text?: string }).text ?? ''
  const mount = ($: Engine) =>
    $.ui.mount({ plugin: 'youarehere', component: 'Pane', requestId: 'youarehere', surface: 'terminal', props: { title: 'You Are Here', isFocused: true, bodyColumns: 90, placement: 'dock', scroll: { offset: 0, bodyRows: 40 }, view: {} } } as never)
  const settled = async ($: Engine, w: { removed: string[] }) => {
    for (let i = 0; i < 200 && w.removed.length === 0; i++) await map($, 'list')
    await map($, 'list')
  }

  test('the command answers at once, and the map is marked when the run is over, also when it failed', async ($, on) => {
    const w = world(on, 1)
    await draw($)
    const ui = await mount($)
    const text = async () => (await ui.findAll({ type: 'Text' })).map(one => one.text).join('\n')
    expect(await map($, 'run node --test a.test.js')).toMatch(/^Running: node --test a\.test\.js/)
    expect(await text()).toMatch(/Running: node --test/)
    expect(await map($, 'run node --test a.test.js')).toMatch(/Still running/)
    w.over.resolve()
    await settled($, w)
    expect(w.ran).toEqual(['node --test a.test.js'])
    expect(w.removed).toEqual(['-rf /tmp/rec'])
    expect(await text()).toMatch(/─ ran 2× [^]*─ not run [^]*it failed, exit 1\)\. 1 of 2 boxes ran\.[^]*→ UNUSED \(taken\)/)
    expect(await text()).not.toMatch(/Running:/)
    await ui.unmount()
  })
  test('code that moved since the map was drawn is found where it is now', async ($, on) => {
    const w = world(on)
    await draw($)
    w.above = '// one\n// two\n'
    w.over.resolve()
    await map($, 'run node --test a.test.js')
    await settled($, w)
    const ui = await mount($)
    // Line 2 was `unused` and is a comment now, line 3 was `pick` and is `add`.
    expect((await ui.findAll({ type: 'Text' })).map(one => one.text).join('\n')).toMatch(/a\.js:5 [^]*─ ran 2× [^]*a\.js:4 [^]*─ not run [^]*→ UNUSED \(taken\)/)
    await ui.unmount()
  })
  test('on a plan it names a command that opens a map', async ($, on) => {
    const w = world(on)
    await $.tool.call({ tool: 'mcp__youarehere__propose_plan', name: 'p', task: 't', boxes: [{ id: 'pick', label: 'PICK', ref: { path: 'a.js', symbol: 'pick' }, files: ['a.js'] }], arrows: [], changes: [{ box: 'pick', kind: 'change', files: ['a.js'], why: 'w' }] } as never)
    expect(await map($, 'run npx jest')).toMatch(/is a plan[^]*\/map open 1/)
    expect(w.ran).toEqual([])
  })
  test('without a report it says so, and marks nothing', async ($, on) => {
    const w = world(on, 1, false)
    await draw($)
    w.over.resolve()
    await map($, 'run node --test a.test.js')
    await settled($, w)
    for (let i = 0; i < 200 && w.toasts.length === 0; i++) await map($, 'list')
    expect(w.toasts.at(-1)).toMatch(/Nothing was recorded[^]*exit 1[^]*1 failing/)
    const ui = await mount($)
    expect((await ui.findAll({ type: 'Text' })).map(one => one.text).join('\n')).not.toMatch(/not run|ran /)
    await ui.unmount()
  })
  test('a run that failed before it reached the code marks nothing, and the map says why', async ($, on) => {
    const w = world(on, 1, true, { isIdle: true, said: 'Test Suites: 77 failed\n\u001b[1mTests:\u001b[0m 0 total\nSnapshots: 0 total\nTime: 1 s\nRan all test suites matching of|one' })
    await draw($)
    const ui = await mount($)
    const text = async () => (await ui.findAll({ type: 'Text' })).map(one => one.text).join('\n')
    w.over.resolve()
    await map($, 'run node --test a.test.js')
    await settled($, w)
    expect(await text()).toMatch(/Nothing is marked: "node --test a\.test\.js" failed with exit 1[^]*77 failed Tests: 0 total Ran all/)
    expect(await text()).not.toMatch(/not run|Recorded/)
    await ui.unmount()
  })
  test('a run that passed and went elsewhere still says what did not run', async ($, on) => {
    const w = world(on, 0, true, { isIdle: true })
    await draw($)
    w.over.resolve()
    await map($, 'run node --test a.test.js')
    await settled($, w)
    const ui = await mount($)
    expect((await ui.findAll({ type: 'Text' })).map(one => one.text).join('\n')).toMatch(/not run[^]*0 of 2 boxes ran/)
    await ui.unmount()
  })
  test('a tool the project does not have is not downloaded, and its own tests are named', async ($, on) => {
    const w = world(on, 0, true, { installed: [] })
    await draw($, 'core.js')
    expect(await map($, 'run npx jest a.test.js')).toMatch(/Nothing was run: jest is not installed[^]*\n {2}\/map run npm run test:a\n {2}\/map run node --test b\.test\.js$/)
    expect(w.ran).toEqual([])
  })
  test('a tool of the workspace above is there', async ($, on) => {
    const w = world(on)
    await draw($)
    expect(await map($, 'run npx jest a.test.js')).toMatch(/^Running: npx jest/)
    w.over.resolve()
    await settled($, w)
  })
  test('/map run alone names the tests that fit the map', async ($, on) => {
    world(on)
    await draw($, 'core.js')
    expect(await map($, 'run')).toMatch(/Which test command\?\nThese tests name code on this map:\n {2}\/map run npm run test:a\n {2}\/map run npx jest b\.test\.js$/)
  })
  test('nothing runs without a map, or for a tool it does not know', async ($, on) => {
    const w = world(on)
    expect(await map($, 'run npx jest')).toMatch(/Open a map first/)
    await draw($)
    expect(await map($, 'run cargo test')).toMatch(/does not know/)
    expect(w.ran).toEqual([])
    expect(w.removed.length).toBe(1)
  })
})

describe('the tests that fit a map', () => {
  test('npx is only held for tools it would download', () => {
    expect(['npx jest a', 'CI=1 npx vitest run', 'npx tsx --test a', 'npm test', 'yarn jest', 'npx jest@29'].map(fetched)).toEqual(['jest', 'vitest', undefined, undefined, undefined, undefined])
    expect(binsOf('/w/repo', 'jest')).toEqual(['/w/repo/node_modules/.bin/jest', '/w/node_modules/.bin/jest'])
  })
  test('names that say nothing are left out, and the test that names the most comes first', () => {
    expect(namesOf(['src/RepoDiscovery.mjs', 'src/index.ts', 'a/api.go', 'src/login.test.ts', 'b/RepoDiscovery.ts'])).toEqual(['RepoDiscovery'])
    expect(testsIn('src/a.ts:One\nt/z.test.mjs:One\nt/z.test.mjs:Two\nt/a.test.mjs:One\nt/a.test.mjs:One\npay/pay_test.go:One\ntests/test_x.py:One\n')).toEqual(['t/z.test.mjs', 'pay/pay_test.go', 't/a.test.mjs', 'tests/test_x.py'])
  })
  test('each is run as the project runs it', () => {
    const scripts = { one: 'node --import ./r.mjs --test t/a.test.mjs', two: 'x && node --test t/b.test.mjs' }
    expect(commandFor('t/a.test.mjs', scripts, ['jest'])).toBe('npm run one')
    expect(commandFor('t/b.test.mjs', scripts, [])).toBe('node --test t/b.test.mjs')
    expect(commandFor('t/b.test.mjs', {}, ['jest', 'vitest'])).toBe('npx vitest run t/b.test.mjs')
    expect(commandFor('t/b.test.mjs', {}, [])).toBe(undefined)
    expect([commandFor('pay/pay_test.go', {}, []), commandFor('tests/test_x.py', {}, [])]).toEqual(['go test ./pay', 'pytest tests/test_x.py'])
  })
})
