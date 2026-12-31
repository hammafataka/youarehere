import { describe, expect, test } from 'claude-code/testing'

import { blockProfile, ignoredNames, refusedFiles, writtenIn } from '../hooks/fence/profile'

const FILES = [
  '.gitignore', 'package.json', 'docs/a.md', 'docs/deep/b.md', 'src/app/other.ts', 'src/app/plan.ts', 'src/lib/x.ts', 'src/main.ts',
]
const profile = (planned: string[], more: Partial<Parameters<typeof blockProfile>[0]> = {}) =>
  blockProfile({ root: '/r', files: FILES, open: [], names: [], planned, isCaseBlind: false, ...more }) ?? ''
/** The paths of the rule that protects files. */
const guarded = (text: string) => [...(/\(deny file-write-data file-write-unlink\n([^]*?)\n\)/.exec(text)?.[1] ?? '').matchAll(/\((\w+) "([^"]+)"\)/g)].map(m => `${m[1]} ${m[2]}`)

describe('the block', () => {
  test('a folder with nothing planned in it takes one rule', () => {
    expect(guarded(profile(['src/app/plan.ts']))).toEqual([
      'literal /r/.gitignore', 'literal /r/package.json', 'subpath /r/docs', 'literal /r/src/app/other.ts', 'subpath /r/src/lib', 'literal /r/src/main.ts',
    ])
  })
  test('a planned file is never guarded, nor a folder on its way', () => {
    const text = profile(['src/app/plan.ts', 'docs/deep/new/c.md'])
    expect(guarded(text).some(one => /plan\.ts|c\.md|subpath \/r\/(src|docs)$|deep$/.test(one))).toBe(false)
    expect(guarded(text).includes('literal /r/docs/a.md')).toBe(true)
    expect(guarded(text).includes('literal /r/docs/deep/b.md')).toBe(true)
  })
  test('a folder that holds guarded files cannot be moved away', () => {
    const [, moved = ''] = /\(deny file-write-unlink\n([^]*?)\n\)/.exec(profile(['src/app/plan.ts'])) ?? []
    for (const dir of ['/r', '/r/src', '/r/src/app']) expect(moved.includes(`(literal "${dir}")`)).toBe(true)
  })
  test('build output inside a guarded folder stays open, and only there', () => {
    const text = profile(['src/app/plan.ts'], { open: ['docs/dist/', 'node_modules/', 'docs/debug.log'] })
    expect(text.includes('(subpath "/r/docs/dist")')).toBe(true)
    expect(text.includes('(subpath "/r/docs/debug.log")')).toBe(true)
    // Nothing guards it, so nothing has to open it.
    expect(text.includes('node_modules')).toBe(false)
  })
  test('a build folder that is not there yet is open where the ignore file covers it', () => {
    const text = profile(['src/app/plan.ts'], { names: [{ folder: '', name: 'dist' }, { folder: '', name: '.next' }, { folder: 'docs/deep', name: 'out' }] })
    expect(text.includes('(require-all (subpath "/r") (regex #"^/r/(.*/)?(dist|\\.next)(/.*)?$"))')).toBe(true)
    expect(text.includes('(require-all (subpath "/r/docs/deep") (regex #"^/r/docs/deep/(.*/)?(out)(/.*)?$"))')).toBe(true)
  })
  test('an ignored name in the path to the repo opens nothing', () => {
    const text = profile(['src/app/plan.ts'], { root: '/tmp/my.app (1)', names: [{ folder: '', name: 'tmp' }] })
    const [, source = ''] = /\(regex #"(\^[^"]+)"\)/.exec(text) ?? []
    expect(new RegExp(source).test('/tmp/my.app (1)/src/main.ts')).toBe(false)
    expect(new RegExp(source).test('/tmp/my.app (1)/docs/tmp/a')).toBe(true)
  })
  test('ignore files give the plain names, and the rest is left', () => {
    const text = '# built\ndist/\n**/coverage\n/local\n*.log\n!keep\npackages/*/lib\n.next/  \r\nwe"ird\n\nnode_modules'
    expect(ignoredNames(text, 'pkg')).toEqual({
      names: ['dist', 'coverage', '.next', 'node_modules'].map(name => ({ folder: 'pkg', name })), open: ['pkg/local'],
    })
  })
  test('git may write, and the exceptions name the same actions as the rule', () => {
    const allows = profile(['src/app/plan.ts'], { open: ['docs/dist/'] }).split('\n').filter(line => line.startsWith('(allow file-write'))
    expect(allows.length).toBe(2)
    // A named action beats a later `file-write*`, so a wildcard here would open nothing.
    for (const line of allows) expect(line).toMatch(/^\(allow file-write-data file-write-unlink file-write-create /)
  })
  test('case counts only where the disk says so', () => {
    expect(guarded(profile(['SRC/App/Plan.ts'], { isCaseBlind: true })).some(one => one.includes('plan.ts'))).toBe(false)
    expect(guarded(profile(['SRC/App/Plan.ts'])).includes('subpath /r/src')).toBe(true)
  })
  test('quotes and backslashes in a name cannot end the rule early', () => {
    const text = profile(['a.ts'], { files: ['a.ts', 'x") (allow default) ("y', 'b\\c'] })
    expect(text.includes('(literal "/r/x\\") (allow default) (\\"y")')).toBe(true)
    expect(text.includes('(literal "/r/b\\\\c")')).toBe(true)
  })
  test('too many rules, or a name no rule can hold, is no block at all', () => {
    const many = Array.from({ length: 900 }, (_, i) => `src/f${i}.ts`)
    expect(blockProfile({ root: '/r', files: many, open: [], names: [], planned: ['src/f1.ts'], isCaseBlind: false })).toBe(undefined)
    expect(blockProfile({ root: '/r', files: many, open: [], names: [], planned: ['a.ts'], isCaseBlind: false })).toMatch(/subpath "\/r\/src"/)
    expect(blockProfile({ root: '/r', files: ['a\nb', 'c'], open: [], names: [], planned: ['c'], isCaseBlind: false })).toBe(undefined)
  })
})

describe('what a command was refused', () => {
  const found = (output: string, command = '') => refusedFiles(output, command, '/r', FILES.filter(one => one !== 'src/app/plan.ts'))
  test('the file is read from the error, however the program words it', () => {
    for (const line of [
      'zsh:1: operation not permitted: src/app/other.ts',
      '/bin/bash: line 1: src/app/other.ts: Operation not permitted',
      "PermissionError: [Errno 1] Operation not permitted: 'src/app/other.ts'",
      "Error: EPERM: operation not permitted, open '/r/src/app/other.ts'",
      "Can't open src/app/other.ts: Operation not permitted, skipping file.",
      'mv: rename src/app/other.ts to /tmp/x: Operation not permitted',
      'open src/app/other.ts: operation not permitted',
    ]) expect(found(line)).toEqual(['src/app/other.ts'])
    expect(found('rm: docs/a.md: Operation not permitted\nrm: docs/deep/b.md: Operation not permitted')).toEqual(['docs/a.md', 'docs/deep/b.md'])
  })
  test('from another folder, a name that fits one file is that file', () => {
    expect(found('zsh:1: operation not permitted: ./other.ts', 'cd src/app && echo x > ./other.ts')).toEqual(['src/app/other.ts'])
  })
  test('an error that names a step and no file is read with its command', () => {
    expect(found('sed: rename(): Operation not permitted', "sed -i '' s/a/b/ src/main.ts")).toEqual(['src/main.ts'])
  })
  test('an error about another place never blames a file the command only named', () => {
    expect(found('open /etc/hosts: Operation not permitted', 'cat src/main.ts > /etc/hosts')).toEqual([])
    expect(found('kill: 123: Operation not permitted', 'cat src/main.ts; kill 123')).toEqual([])
    expect(found('touch: src/app/plan.ts: Operation not permitted', 'cp src/main.ts src/app/plan.ts')).toEqual([])
  })
  test('a command writes to a file behind > or through a program that changes it', () => {
    for (const command of [
      'echo x >> README.md; echo "exit $?"; tail -3 README.md', 'echo x>README.md', "echo x > './docs/README.md'", 'cd docs && echo x >| README.md',
      'cat a | tee -a README.md | head', "sed -i '' 's|a|b|' README.md; git diff", 'rm -f README.md || true', "perl -pi -e 's/a/b/' README.md",
    ]) expect([command, writtenIn(command, ['docs/README.md'])]).toEqual([command, ['docs/README.md']])
    for (const command of ['cat README.md', 'grep "not permitted" README.md > /tmp/log', "sed -n 1,3p README.md", 'echo x > OTHER-README.md', 'echo x > README.md.bak', 'npm test'])
      expect([command, writtenIn(command, ['docs/README.md'])]).toEqual([command, []])
  })
  test('code and other errors that speak of it are not an error', () => {
    expect(found("src/main.ts:12:  if (error.code === 'EPERM') retry('docs/a.md')")).toEqual([])
    expect(found('src/main.ts: this is not permitted here')).toEqual([])
    expect(found('src/app/other.ts: No such file or directory')).toEqual([])
  })
})
