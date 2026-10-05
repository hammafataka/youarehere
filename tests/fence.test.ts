import { describe, expect, test } from 'claude-code/testing'

import { folded, isInPlan, isPlaceable, within } from '../hooks/fence/paths'
import { ABSENT, changedPaths, parseRaw, parseStatus, staysBehind, type Snapshot } from '../hooks/fence/shell'
import { parsePlan, repoPath, withFiles } from '../hooks/plan/approve'
import type { Plan } from '../types'

const snap = (head: string, dirty: Record<string, string> = {}): Snapshot => ({ head, dirty: new Map(Object.entries(dirty)) })
const none = new Map()

const RAW = {
  name: 'login', task: 'faster login',
  boxes: [{ id: 'auth', label: 'Auth', files: ['src/auth.ts'] }, { id: 'cache', label: 'Cache' }],
  arrows: [{ from: 'auth', to: 'cache' }],
  changes: [
    { box: 'auth', kind: 'change', files: ['src/auth.ts', './tests/../tests/auth.test.ts'], why: 'use the cache' },
    { box: 'cache', kind: 'new', files: ['/repo/src/cache.ts'], why: 'keep sessions for one hour' },
  ],
}
const plan = (): Plan => {
  const parsed = parsePlan(RAW, 'x', '/repo')
  if ('errors' in parsed) throw new Error(parsed.errors.join())

  return parsed.plan
}

describe('paths', () => {
  test('.. is folded and cannot climb out', () => {
    expect(folded('/repo/src/../../etc/passwd')).toBe('/etc/passwd')
    expect(repoPath('/repo', 'src/../../x')).toBe(undefined)
    expect(repoPath('/repo', '/repo/src/./a.ts')).toBe('src/a.ts')
    expect(repoPath('/repo', '/repository/a.ts')).toBe(undefined)
  })
  test('a sibling folder with the same start is outside', () => {
    expect(within('/repo', '/repo2/a.ts', false)).toBe(undefined)
    expect(within('/repo', '/repo/a/b.ts', false)).toBe('a/b.ts')
  })
  test('case counts only where the disk says so', () => {
    expect(isInPlan(plan(), 'SRC/Auth.ts', true)).toBe(true)
    expect(isInPlan(plan(), 'SRC/Auth.ts', false)).toBe(false)
    expect(within('/Repo', '/repo/A.ts', true)).toBe('A.ts')
    expect(within('/Repo', '/repo/A.ts', false)).toBe(undefined)
  })
  test('accents spelled two ways are one file', () => {
    const p = plan()
    p.changes[0]!.files.push('src/caf\u00e9.ts')
    expect(isInPlan(p, 'src/cafe\u0301.ts', false)).toBe(true)
  })
  test('spellings a tool may read its own way are not placed', () => {
    for (const path of ['~/x', ' /repo/a', '//host/share', 'C:x', '', '/repo/a/', '/repo/a\0b']) expect(isPlaceable(path)).toBe(false)
    expect(isPlaceable('/repo/src/a.ts')).toBe(true)
  })
})

describe('what a command changed', () => {
  test('git status is read by path, spaces and deletions included', () => {
    expect(parseStatus(' M a b.ts\0?? new/\0 D gone.ts\0D  left.ts\0')).toEqual([
      { path: 'a b.ts', isGone: false, isFolder: false },
      { path: 'new', isGone: false, isFolder: true },
      { path: 'gone.ts', isGone: true, isFolder: false },
      { path: 'left.ts', isGone: true, isFolder: false },
    ])
  })
  test('nothing changed is nothing', () => {
    expect(changedPaths(snap('1', { a: 'x' }), snap('1', { a: 'x' }), none)).toEqual([])
  })
  test('a file that was dirty and changed again is seen', () => {
    expect(changedPaths(snap('1', { a: 'x' }), snap('1', { a: 'y' }), none)).toEqual(['a'])
  })
  test('a new file, a deleted one and a reverted one are seen', () => {
    expect(changedPaths(snap('1', { c: 'z' }), snap('1', { a: 'x', b: ABSENT }), none)).toEqual(['a', 'b', 'c'])
  })
  test('a change hidden in a commit is seen', () => {
    const moved = parseRaw(`:100644 100644 ${'1'.repeat(40)} ${'2'.repeat(40)} M\0other.ts\0`)
    expect(changedPaths(snap('1'), snap('2'), moved)).toEqual(['other.ts'])
  })
  test('a commit of work that was already there changes nothing', () => {
    const moved = parseRaw(`:000000 100644 ${'0'.repeat(40)} ${'2'.repeat(40)} A\0mine.ts\0`)
    expect(changedPaths(snap('1', { 'mine.ts': '2'.repeat(40) }), snap('2'), moved)).toEqual([])
  })
  test('commands that go on after they return are told apart', () => {
    for (const command of ['sleep 5 && x &', 'a & b', '(x &)', 'nohup x']) expect(staysBehind({ command })).toBe(true)
    for (const command of ['a && b', 'x 2>&1', 'x &> f', 'a || b']) expect(staysBehind({ command })).toBe(false)
    expect(staysBehind({ command: 'x', run_in_background: true })).toBe(true)
  })
})

describe('plans', () => {
  test('files become exact repo paths, and it starts as a draft', () => {
    expect(plan().changes.flatMap(c => c.files)).toEqual(['src/auth.ts', 'tests/auth.test.ts', 'src/cache.ts'])
    expect(plan().state).toBe('draft')
  })
  test('patterns, folders, and outside files are refused by name', () => {
    const bad = parsePlan(
      { ...RAW, changes: [{ box: 'auth', kind: 'change', files: ['src/*.ts', 'src/', '../x.ts'], why: 'w' }] },
      'x', '/repo',
    )
    const errors = 'errors' in bad ? bad.errors.join('; ') : ''
    for (const path of ['src/*.ts', 'src/', '../x.ts']) expect(errors.includes(`"${path}"`)).toBe(true)
  })
  test('a plan with no changes is refused', () => {
    expect('errors' in parsePlan({ ...RAW, changes: [] }, 'x', '/repo')).toBe(true)
  })
  test('an added file joins its box, or gets one', () => {
    const more = withFiles(plan(), ['README.md', 'src/auth.ts'], 'now')
    expect(isInPlan(more, 'README.md', false)).toBe(true)
    expect(more.map.boxes.length).toBe(3)
    expect(more.changes.length).toBe(3)
  })
})
