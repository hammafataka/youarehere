import { describe, expect, test } from 'claude-code/testing'

import { checkMap, checkRef, inOldOrder, parseMap, summary } from '../hooks/map/check'
import { openingFor } from '../hooks/map/editor'
import { layoutMap, type Layout } from '../hooks/map/layout'
import { boxRows, footerRows, plainText } from '../hooks/map/render'
import { layoutSteps } from '../hooks/map/sequence'
import { atRest, namedIn, withTouch } from '../hooks/map/touch'
import { cells, cut } from '../hooks/map/width'
import type { WayMap } from '../types'

const SOURCE = ['// login handler', '', 'import x', '', '', '', '', '', '', 'export function login() {', '  return check()', '}'].join('\n')

/** The drawing as the terminal shows it, boxes over arrows. */
const painted = (layout: Layout): string => {
  const rows = Array.from({ length: layout.height }, (_, i) => [...(layout.lines[i] ?? '').padEnd(layout.width)])
  for (const one of layout.boxes) {
    const under = rows[one.y + one.rows.length + 1]!
    const ports = under.flatMap((c, x) => (c !== ' ' && x > one.x && x < one.x + one.width - 1 ? [x - one.x] : []))
    boxRows(one, { top: '', bottom: '' }, one.box.status === 'guess', ports).forEach((row, r) =>
      [...row].forEach((c, i) => (rows[one.y + r]![one.x + i] = c)),
    )
  }

  return rows.map(row => row.join('').trimEnd()).join('\n')
}

const mapOf = (edges: string[], loose: string[] = []): WayMap => {
  const ids = [...new Set(edges.flatMap(e => e.split('>')))]

  return {
    version: 1, id: 'm', title: 'm',
    boxes: ids.map(id => ({ id, label: id, files: [], status: loose.includes(id) ? 'guess' : 'checked', ref: { path: `src/${id}.ts` } })),
    arrows: edges.map(e => ({ from: e.split('>')[0]!, to: e.split('>')[1]!, status: loose.includes(e) ? 'guess' : 'checked' })),
  }
}

describe('the code check', () => {
  test('a symbol at its line is checked', () => {
    expect(checkRef({ path: 'a', line: 10, symbol: 'login' }, SOURCE)).toEqual({ ref: { path: 'a', line: 10, symbol: 'login' }, status: 'checked' })
  })
  test('a symbol that moved gets its real line, the definition first', () => {
    expect(checkRef({ path: 'a', line: 400, symbol: 'login' }, SOURCE).ref.line).toBe(10)
  })
  test('a missing symbol, or a part of a longer word, is a guess', () => {
    expect(checkRef({ path: 'a', line: 10, symbol: 'logout' }, SOURCE).status).toBe('guess')
    expect(checkRef({ path: 'a', line: 10, symbol: 'logi' }, SOURCE).status).toBe('guess')
  })
  test('a missing file is a guess', () => {
    expect(checkRef({ path: 'a', symbol: 'login' }, undefined).status).toBe('guess')
  })
  test('a line with no symbol is dropped, not trusted', () => {
    expect(checkRef({ path: 'a', line: 7 }, SOURCE)).toEqual({ ref: { path: 'a' }, status: 'checked' })
  })
  test('a qualified name is found by its last part', () => {
    expect(checkRef({ path: 'a', line: 10, symbol: 'Auth.login()' }, SOURCE).status).toBe('checked')
  })
  test('Claude cannot say that a box is checked', () => {
    const parsed = parseMap({ title: 't', boxes: [{ id: 'a', label: 'A', status: 'checked' }] }, 'x')
    expect('map' in parsed && checkMap(parsed.map, new Map()).boxes[0]?.status).toBe('guess')
  })
  test('an arrow to no box is an error that names it', () => {
    const parsed = parseMap({ title: 't', boxes: [{ id: 'a', label: 'A' }], arrows: [{ from: 'a', to: 'zz' }] }, 'x')
    expect('errors' in parsed && parsed.errors.join()).toMatch(/zz/)
  })
  test('the summary is one short line that names the guesses', () => {
    expect(summary(mapOf(['A>B', 'A>Email'], ['Email']))).toBe('Drawn: 3 boxes, 2 arrows, 1 guess (Email)')
  })
})

/** A real map that was hard to read: every name cut, arrows sharing lines. */
const PUBLISHING = [
  'Live sync loop>Discovery scan', 'Live sync loop>Clone cache', 'Doc page>Reader API', 'Discovery scan>Register book',
  'Discovery scan>GitHub repos', 'Reader API>Clone cache', 'Reader API>Book registry', 'Admin access>Book registry',
  'Register book>Clone cache', 'Register book>Book registry', 'Register book>Audit trail', 'Clone cache>GitHub repos',
]

describe('the layout', () => {
  test('ten boxes in half a wide terminal keep their whole names', () => {
    const layout = layoutMap(mapOf(PUBLISHING), 74)!
    expect(layout.width <= 74).toBe(true)
    expect(layout.boxes.flatMap(one => one.rows).join()).not.toMatch(/…/)
  })
  test('a five-box map fits a side pane, top to bottom', () => {
    const layout = layoutMap(mapOf(['Login>Auth', 'Login>Email', 'Auth>Cache', 'Cache>Users'], ['Email', 'Login>Email']), 44)!
    expect(layout.width <= 44).toBe(true)
    expect(`\n${painted(layout)}\n`).toBe(`
         ┌───────────┐
         │ Login     │
         │ Login.ts  │
         └─────┬─────┘
               │
       ┌╌╌╌╌╌╌╌┴───────┐
       ▼               ▼
 ┌╌╌╌╌╌╌╌╌╌╌╌┐   ┌───────────┐
 ╎ Email     ╎   │ Auth      │
 ╎           ╎   │ Auth.ts   │
 └╌╌╌╌╌╌╌╌╌╌╌┘   └─────┬─────┘
                       │
                       │
                       ▼
                 ┌───────────┐
                 │ Cache     │
                 │ Cache.ts  │
                 └─────┬─────┘
                       │
                       │
                       ▼
                 ┌───────────┐
                 │ Users     │
                 │ Users.ts  │
                 └───────────┘
`)
  })

  // Every shape: no arrow may touch a box it does not belong to, no two boxes
  // may overlap, and every arrow must arrive.
  const shapes: Record<string, string[]> = {
    diamond: ['a>b', 'a>c', 'b>d', 'c>d'],
    long: ['a>b', 'b>c', 'c>d', 'a>d', 'a>c'],
    cycle: ['a>b', 'b>c', 'c>a'],
    both: ['a>b', 'b>a'],
    fan: ['a>b', 'a>c', 'a>d', 'a>e', 'b>f', 'c>f', 'd>f', 'e>f'],
    tangle: ['a>x', 'a>y', 'a>z', 'b>x', 'b>y', 'b>z', 'c>x', 'c>y', 'c>z'],
    islands: ['a>b', 'c>d', 'e>f'],
    self: ['a>a', 'a>b'],
    publishing: PUBLISHING,
  }
  for (const [name, edges] of Object.entries(shapes))
    test(`${name}: boxes stay clear and arrows arrive`, () => {
      const layout = layoutMap(mapOf(edges), 200)!
      for (const [i, one] of layout.boxes.entries()) {
        for (const other of layout.boxes.slice(i + 1))
          expect(one.y !== other.y || one.x + one.width < other.x || other.x + other.width < one.x).toBe(true)
        // The rows inside a box hold no part of any arrow.
        for (const row of one.rows.map((_, r) => r + 1))
          for (let x = one.x - 1; x < one.x + one.width; x++) expect(layout.lines[one.y + row]![x] ?? ' ').toBe(' ')
      }
      const heads = (layout.lines.join('').match(/[▼▲]/g) ?? []).length
      const targets = new Set(edges.map(e => e.split('>')).filter(([a, b]) => a !== b).map(([, b]) => b))
      expect(heads >= targets.size).toBe(true)
      expect(layout.tangles).toBe(0)
    })

  test('200 random maps: arrows can always be told apart', () => {
    let seed = 7
    const random = (n: number) => (seed = (seed * 48271) % 2147483647) % n
    let tangled = 0
    for (let i = 0; i < 200; i++) {
      const size = 4 + random(9)
      const edges = [...new Set(Array.from({ length: size + random(6) }, () => `n${random(size)}>n${random(size)}`))]
      if ((layoutMap(mapOf(edges), 400)?.tangles ?? 0) > 0) tangled++
    }
    expect(tangled).toBe(0)
  })
  test('60 boxes lay out, or say they do not fit', () => {
    const edges = Array.from({ length: 59 }, (_, i) => `n${Math.floor(i / 3)}>n${i + 1}`)
    expect(layoutMap(mapOf(edges), 2000)?.boxes.length).toBe(60)
    expect(layoutMap(mapOf(edges), 40)).toBe(undefined)
  })
  test('a redraw keeps the boxes that stay in their order', () => {
    const next = inOldOrder(mapOf(['d>c', 'c>b', 'b>a']), mapOf(['a>b', 'b>c']))
    expect(next.boxes.map(b => b.id).join('')).toBe('abcd')
  })
  test('a sequence diagram draws its steps in order', () => {
    const map: WayMap = {
      ...mapOf(['Web>API', 'API>DB']), arrows: [],
      steps: [
        { from: 'Web', to: 'API', label: 'log in', status: 'checked' },
        { from: 'API', to: 'DB', label: 'find the user by email', status: 'checked' },
        { from: 'API', to: 'Web', label: 'token', status: 'guess' },
      ],
    }
    const drawn = layoutSteps(map, 60)!
    expect(drawn.lines.slice(4).join('\n')).toBe(
      [
        '       │ 1 log in      │               │',
        '       │──────────────►│               │',
        '       │               │ 2 find the    │',
        '       │               │ user by email │',
        '       │               │──────────────►│',
        '       │ 3 token       │               │',
        '       │◄╌╌╌╌╌╌╌╌╌╌╌╌╌╌│               │',
        '       │               │               │',
      ].join('\n'),
    )
    expect(layoutSteps(map, 20)).toBe(undefined)
  })
  test('five boxes with long names still fit half a 160-column terminal', () => {
    const ids = ['Client app', 'Auth controller', 'Auth service', 'Prisma client', 'Token utils']
    const map: WayMap = {
      ...mapOf(ids.slice(1).map((id, i) => `${ids[i]}>${id}`)),
      steps: [{ from: 'Auth controller', to: 'Auth service', label: 'login with the body', status: 'checked' }],
    }
    expect(layoutSteps(map, 70)!.width <= 70).toBe(true)
  })
  test('text is measured in cells', () => {
    expect(cells('登录')).toBe(4)
    expect(cut('abcdef', 4)).toBe('abc…')
  })
  test('the plain text says what is a guess', () => {
    expect(plainText({ map: mapOf(['A>B'], ['B']) }).join('\n')).toMatch(/\? B \(a guess\)/)
  })
})

test('editors get the line in their own way', () => {
  expect(openingFor('code', '/a b.ts', 4)).toEqual({ argv: ['code', '-g', '/a b.ts:4'], needsTerminal: false })
  expect(openingFor('/usr/bin/nvim', '/a.ts', 4)).toEqual({ argv: ['/usr/bin/nvim', '+4', '/a.ts'], needsTerminal: true })
  expect(openingFor('vim', '/a.ts', undefined).argv).toEqual(['vim', '/a.ts'])
})

test('the pane opens with room for all the words about a box', () => {
  const map = mapOf(['A>B'])
  const why = 'Match rows by owner and repo name instead of the exact URL; branch and lane rules stay the same.'
  const plan = { version: 1, name: 'p', task: 'p', state: 'draft', map, changes: [{ box: 'A', kind: 'change', files: ['src/a.ts'], why }] } as const
  expect(footerRows({ map, plan: { ...plan, changes: [...plan.changes].map(c => ({ ...c, files: [...c.files] })) } }, 40)).toBe(4)
  expect(footerRows({ map }, 40)).toBe(2)
})

describe('the live map', () => {
  test('a file only read is not done, a changed one stays done when read again', () => {
    const list = withTouch(withTouch(withTouch([], ['a'], 'reading'), ['b'], 'done'), ['b'], 'reading')
    expect(list.map(one => `${one.path} ${one.kind}`)).toEqual(['b reading'])
    expect(atRest(list)).toEqual([{ path: 'b', kind: 'done' }])
  })
  test('a command names files by path, or by a name only one has', () => {
    const files = ['src/a/index.ts', 'src/b/index.ts', 'src/auth.ts']
    expect(namedIn("sed -i '' s/x/y/ src/a/index.ts && node auth.ts", files)).toEqual(['src/a/index.ts', 'src/auth.ts'])
    expect(namedIn('cat index.ts my-auth.ts auth.ts.bak', files)).toEqual([])
  })
})
