import { describe, expect, test } from 'claude-code/testing'

import { parseMap } from '../hooks/map/check'
import { cells } from '../hooks/map/width'
import { parseFiles, parseReview } from '../hooks/review/changes'
import { readMap } from '../hooks/review/import'
import { putIn, reviewText } from '../hooks/review/text'
import type { FileChange, Review, WayMap } from '../types'

const STATUS = 'M\0src/pay.ts\0A\0src/refund.ts\0D\0src/old.ts\0R096\0src/a.ts\0src/b.ts\0M\0logo.png\0'
const NUMBERS = '10\t2\tsrc/pay.ts\x0030\t0\tsrc/refund.ts\x000\t12\tsrc/old.ts\x001\t1\t\0src/a.ts\0src/b.ts\0-\t-\tlogo.png\0'

const file = (path: string, more: Partial<FileChange> = {}): FileChange => ({ path, kind: 'change', added: 1, gone: 0, ...more })
const mapOf = (labels: string[]): WayMap => {
  const parsed = parseMap({ title: 'refunds', boxes: labels.map(label => ({ id: label, label, files: [`src/${label}.ts`] })), arrows: labels.slice(1).map((to, i) => ({ from: labels[i], to })) }, 'm')
  if ('errors' in parsed) throw new Error(parsed.errors.join())

  return parsed.map
}
const reviewOf = (files: FileChange[], raw: { changes?: unknown; routine?: unknown }, map: WayMap): Review => {
  const got = parseReview(raw, files, map, '/r')
  if ('errors' in got) throw new Error(got.errors.join())

  return { base: 'main', from: 'aaaaaaaaaa', head: 'bbbbbbbbbb', files, ...got }
}

describe('what git says changed', () => {
  test('kinds, renames and counts are read, and a picture has none', () => {
    expect(parseFiles(STATUS, NUMBERS)).toEqual([
      { path: 'src/pay.ts', kind: 'change', added: 10, gone: 2 },
      { path: 'src/refund.ts', kind: 'new', added: 30, gone: 0 },
      { path: 'src/old.ts', kind: 'removed', added: 0, gone: 12 },
      { path: 'src/b.ts', kind: 'renamed', was: 'src/a.ts', added: 1, gone: 1 },
      { path: 'logo.png', kind: 'change', added: 0, gone: 0 },
    ])
  })
})

describe('the groups Claude makes', () => {
  const files = [file('src/pay.ts'), file('src/new.ts', { kind: 'new' }), file('src/old.ts', { kind: 'removed' }), file('src/b.ts', { kind: 'renamed', was: 'src/a.ts' }), file('x.lock')]
  const map = mapOf(['pay', 'new', 'old', 'calm'])
  test('the kind of a box comes from git', () => {
    const got = reviewOf(files, {
      changes: [{ box: 'pay', files: ['src/pay.ts', 'src/a.ts'], why: 'w' }, { box: 'new', files: ['/r/src/new.ts'], why: 'w' }, { box: 'old', files: ['src/old.ts'], why: 'w' }],
      routine: [{ label: 'Lockfile', files: ['x.lock'] }],
    }, map)
    expect(got.changes.map(one => [one.box, one.kind, one.files])).toEqual([
      ['pay', 'change', ['src/pay.ts', 'src/b.ts']], ['new', 'new', ['src/new.ts']], ['old', 'removed', ['src/old.ts']],
    ])
    expect(got.missing).toEqual([])
  })
  test('a changed file in no group is missing, never forgotten', () => {
    expect(reviewOf(files, { changes: [{ box: 'pay', files: ['src/pay.ts'], why: 'w' }] }, map).missing).toEqual(['src/new.ts', 'src/old.ts', 'src/b.ts', 'x.lock'])
  })
  test('a file that did not change, or no such box, is refused by name', () => {
    const got = parseReview({ changes: [{ box: 'pay', files: ['src/calm.ts'], why: 'w' }, { box: 'nope', files: ['src/pay.ts'], why: 'w' }, { box: 'pay', files: ['src/pay.ts'] }] }, files, map, '/r')
    const errors = 'errors' in got ? got.errors.join('; ') : ''
    expect(errors).toMatch(/src\/calm\.ts/)
    expect(errors).toMatch(/nope/)
    expect(errors).toMatch(/why/)
  })
})

describe('the text of a pull request map', () => {
  const many = Array.from({ length: 74 }, (_, i) => file(`src/part${i % 6}/file${i}.ts`, { added: i, gone: 1 }))
  const labels = ['Checkout page', 'Payment API', 'Refunds', 'Ledger', 'Mail', 'Admin']
  const map = mapOf(labels)
  const big = reviewOf(many, {
    changes: labels.slice(0, 5).map((box, p) => ({ box, files: many.filter((_, i) => i % 6 === p && i < 60).map(one => one.path), why: `Because of ${box}.` })),
    routine: [{ label: 'Tests', files: many.slice(60, 73).map(one => one.path) }],
  }, map)

  test('74 files: each one is in it, and the drawing fits', () => {
    const text = reviewText(map, big)
    for (const one of many) expect(text.includes(one.path)).toBe(true)
    const drawing = /```text\n([^]*?)```/.exec(text)?.[1] ?? ''
    expect(drawing).toMatch(/Checkout page/)
    expect(drawing).toMatch(/changed · 10 files/)
    expect(Math.max(...drawing.split('\n').map(cells)) <= 100).toBe(true)
    expect(text).toMatch(/Not on the map/)
  })
  test('in a crowded row the number of files is still there', () => {
    const wide = mapOf(['Hub'])
    const ids = Array.from({ length: 5 }, (_, i) => `Long part name ${i}`)
    const all: WayMap = { ...wide, boxes: [...wide.boxes, ...mapOf(ids).boxes], arrows: ids.map(to => ({ from: 'Hub', to, status: 'guess' })) }
    const files = ids.flatMap((_, i) => [file(`a${i}.ts`), file(`b${i}.ts`)])
    const text = reviewText(all, reviewOf(files, { changes: ids.map((box, i) => ({ box, files: [`a${i}.ts`, `b${i}.ts`], why: 'w' })) }, all))
    expect(/```text\n([^]*?)```/.exec(text)![1]!.match(/changed · 2/g)?.length).toBe(5)
  })
  test('words from code notify nobody and cannot leave their place', () => {
    const loud = mapOf(['@octo </summary><b>', 'pay'])
    const text = reviewText(loud, reviewOf([file('src/@octo/`x`.ts')], { changes: [{ box: '@octo </summary><b>', files: ['src/@octo/`x`.ts'], why: 'Ask @octo about #12 --> now' }] }, loud))
    const outside = text.replace(/```text\n[^]*?```/g, '').replace(/<!-- youarehere:data [^]*? -->/g, '').replace(/(`+)[^\n]*?\1/g, '')
    expect(outside).toMatch(/Ask @<!-- -->octo about #<!-- -->12/)
    expect(/@octo|#12|<\/summary><b>/.test(outside)).toBe(false)
    expect(text.split('-->').length).toBe(text.split('<!--').length)
  })
  test('too long for GitHub, it drops its own data first and says what else', () => {
    const huge = Array.from({ length: 1500 }, (_, i) => file(`src/some/quite/deep/folder/part${i}/file-number-${i}.ts`))
    const text = reviewText(mapOf(['a', 'b']), reviewOf(huge, { changes: [{ box: 'a', files: huge.map(one => one.path), why: 'w' }] }, mapOf(['a', 'b'])), 60_000)
    expect(text.length <= 60_000).toBe(true)
    expect(text.includes('youarehere:data')).toBe(false)
    expect(text).toMatch(/file lists are left out/)
  })
})

describe('putting it in a description', () => {
  const block = (word: string) => `<!-- youarehere:start -->\n${word}\n<!-- youarehere:end -->`
  test('the first time it goes below what is there', () => {
    expect(putIn('My words.\r\n', block('one'))).toEqual({ body: `My words.\n\n${block('one')}`, isReplacing: false })
    expect(putIn('', block('one'))).toEqual({ body: block('one'), isReplacing: false })
  })
  test('the second time only the map changes', () => {
    const body = `Before\r\n\r\n${block('one').replace(/\n/g, '\r\n')}\r\n\r\nAfter $& $1`
    expect(putIn(body, block('two $&'))).toEqual({ body: `Before\n\n${block('two $&')}\n\nAfter $& $1`, isReplacing: true })
  })
  test('damaged markers stop it', () => {
    for (const body of ['<!-- youarehere:start --> x', 'x <!-- youarehere:end -->', `${block('a')}\n${block('b')}`, '<!-- youarehere:end --> <!-- youarehere:start -->'])
      expect('error' in putIn(body, block('two'))).toBe(true)
  })
})

describe('a map from somebody else', () => {
  const hex = (c: string) => c.repeat(40)
  const map = mapOf(['pay', 'mail'])
  const review = { ...reviewOf([file('src/pay.ts', { added: 3 }), file('x.lock')], { changes: [{ box: 'pay', files: ['src/pay.ts'], why: 'A --> "b" <b>' }], routine: [{ label: 'Lock', files: ['x.lock'] }] }, map), from: hex('a'), head: hex('b') }
  const withData = (change: (raw: Record<string, never>) => void) => {
    const raw = JSON.parse(/youarehere:data (.*) -->/.exec(reviewText(map, review))![1]!) as Record<string, never>
    change(raw)

    return `<!-- youarehere:data ${JSON.stringify(raw)} -->`
  }
  test('what was written is read back', () => {
    const got = readMap(`Hi\n\n${reviewText(map, review)}`, 'm', '/r')
    if ('error' in got) throw new Error(got.error)
    expect(got.review).toEqual(review)
    expect(got.map.boxes.map(box => [box.label, box.status])).toEqual([['pay', 'guess'], ['mail', 'guess']])
  })
  test('paths out of the repo are dropped, and long words are cut', () => {
    const got = readMap(withData(raw => {
      const boxes = raw.boxes as unknown as { label: string; files: string[]; ref?: unknown }[]
      Object.assign(boxes[1]!, { label: 'x'.repeat(900), files: ['../../etc/passwd', '/etc/passwd', 'src/mail.ts'], ref: { path: '/etc/passwd', symbol: 'root' } })
    }), 'm', '/r')
    if ('error' in got) throw new Error(got.error)
    expect(got.map.boxes[1]!.files).toEqual(['src/mail.ts'])
    expect(got.map.boxes[1]!.ref).toBe(undefined)
    expect(got.map.boxes[1]!.label.length <= 60).toBe(true)
  })
  test('a commit that is no commit, and broken data, are refused', () => {
    expect('error' in readMap(withData(raw => Object.assign(raw.review as unknown as object, { head: '--output=/tmp/x' })), 'm', '/r')).toBe(true)
    expect('error' in readMap('<!-- youarehere:data {"v":1, -->', 'm', '/r')).toBe(true)
    expect(readMap('Just words', 'm', '/r')).toEqual({ error: 'has no You Are Here map to open.' })
  })
})
