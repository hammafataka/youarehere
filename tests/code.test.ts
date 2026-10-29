import { describe, expect, test } from 'claude-code/testing'

import { checkMap, checkRef } from '../hooks/map/check'
import type { WayMap } from '../types'

const status = (path: string, symbol: string, source: string, line?: number) => checkRef({ path, symbol, ...(line === undefined ? {} : { line }) }, source).status
const lineOf = (path: string, symbol: string, source: string, line?: number) => checkRef({ path, symbol, ...(line === undefined ? {} : { line }) }, source).ref.line

describe('a word is not a place in the code', () => {
  test('in a comment', () => {
    expect(status('a.ts', 'charge', '// charge the card\n/** charge() */\npay()')).toBe('guess')
    expect(status('a.py', 'charge', '# charge the card\npay()')).toBe('guess')
    expect(status('a.java', 'charge', 'class A { /* charge */ int pay() { return 1; } }')).toBe('guess')
    expect(status('a.go', 'charge', 'package a\n// charge\nfunc Pay() {}')).toBe('guess')
    expect(status('a.rs', 'charge', '// charge\nfn pay() {}')).toBe('guess')
    expect(status('a.cpp', 'charge', '// charge\nint pay() { return 1; }')).toBe('guess')
    expect(status('a.php', 'charge', '<?php // charge\nfunction pay() {}')).toBe('guess')
  })
  test('in a sentence, but a whole string is a route or an event', () => {
    expect(status('a.ts', 'charge', "throw new Error('cannot charge the card')")).toBe('guess')
    expect(status('a.tsx', 'charge', 'const a = <p>charge the card</p>')).toBe('guess')
    expect(status('a.ts', '/users/login', "router.post('/users/login', go)")).toBe('checked')
    expect(status('a.ts', 'POST /users/login', "router.post('/users/login', go)")).toBe('checked')
    expect(status('a.ts', 'user.created', 'bus.on("user.created", go)')).toBe('checked')
    expect(status('a.ts', 'user.created', '// user.created\nbus.on("order.created", go)')).toBe('guess')
    // A part of a route is a place too, where nothing better is near.
    expect(lineOf('a.ts', 'login', "router.post('/users/login', async req => {\n  try {\n    login(req)\n  } catch {}\n})", 1)).toBe(1)
    expect(lineOf('a.ts', 'login', "router.post('/users/login', async req => {\n  try {\n    login(req)\n  } catch {}\n})")).toBe(3)
    expect(status('a.py', '/login', "@app.route('/login')\ndef go(): pass")).toBe('checked')
  })
})

describe('the function that was meant', () => {
  const two = 'class Refunds {\n  charge() { return 1 }\n}\nclass Payments {\n  charge() { return 2 }\n}\n'
  test('of two with one name, the one in the class that was named', () => {
    expect(lineOf('a.ts', 'Payments.charge', two)).toBe(5)
    expect(lineOf('a.ts', 'Refunds.charge()', two)).toBe(2)
    expect(lineOf('a.py', 'B.go', 'class A:\n  def go(self): pass\nclass B:\n  def go(self): pass')).toBe(4)
    expect(lineOf('a.java', 'B.go', 'class A { void go() {}\n}\nclass B {\n void go() {} }')).toBe(4)
    expect(lineOf('a.go', 'B.Go', 'package a\nfunc (a *A) Go() {}\nfunc (b *B) Go() {}')).toBe(3)
    expect(lineOf('a.rs', 'B::go', 'impl A { fn go() {} }\nimpl B { fn go() {} }')).toBe(2)
    expect(lineOf('a.cpp', 'B::go', 'void A::go() {}\nvoid B::go() {}')).toBe(2)
    expect(lineOf('a.php', 'B::go', '<?php class A { function go() {} }\nclass B { function go() {} }')).toBe(2)
  })
  test('one of the same name in another class is not it', () => {
    const one = 'class Refunds {\n  charge() { return 1 }\n}'
    expect(status('a.ts', 'Payments.charge', one)).toBe('guess')
    expect(status('a.go', 'B.Go', 'package a\nfunc (a *A) Go() {}')).toBe('guess')
    expect(status('a.cpp', 'B::go', 'void A::go() {}')).toBe('guess')
    // Without a class to speak against it, the name in front may be the file or the module.
    expect(status('payments.ts', 'payments.charge', 'export const charge = () => 1')).toBe('checked')
    expect(status('payments.ts', 'Payments.charge', one)).toBe('checked')
    expect(status('a.ts', 'Payments.charge', 'class Refunds {\n  run() { this.charge() }\n}')).toBe('guess')
    expect(status('a.ts', 'Base.charge', 'class Refunds extends Base {\n  run() { this.charge() }\n}')).toBe('checked')
    // A call on something whose type it cannot know is no contradiction.
    expect(status('a.ts', 'UserRepository.find', 'class UserService {\n  run() { return this.users.find(1) }\n}')).toBe('checked')
    expect(lineOf('a.ts', 'authService.login', 'login()\nconst x = 1\nauthService.login(x)')).toBe(3)
  })
  test('a definition is told apart from a use, an import and a parameter', () => {
    const source = "import { login } from './a'\nconst f = (login: string) => login\nf(login)\n\n\n\n\n\n\nexport const login = () => 1\nlogin()"
    expect(lineOf('a.ts', 'login', source)).toBe(10)
    expect(lineOf('a.py', 'login', 'from a import login\nlogin()\ndef login(): pass')).toBe(3)
    expect(lineOf('a.ts', 'login', "import { login } from './a'\n\n\n\n\nrun(login)")).toBe(6)
    expect(lineOf('a.ts', 'login', "import { login } from './a'")).toBe(1)
    // Near the line Claude gave, the nearest one wins as before.
    expect(lineOf('a.ts', 'login', source, 3)).toBe(3)
  })
  test('a language it does not know, a broken file and a huge one get the check by words', () => {
    expect(status('a.dart', 'charge', '// charge\nvoid pay() {}')).toBe('checked')
    expect(status('a.ts', 'charge', 'class {{{ ] charge ((')).toBe('checked')
    expect(status('a.ts', 'charge', `// charge\n${'x\n'.repeat(210_000)}`)).toBe('checked')
  })
})

describe('an arrow the code speaks against', () => {
  const sources = new Map([
    ['route.ts', 'export const route = () => {\n  login()\n  audit()\n}'],
    ['auth.ts', 'export const login = () => 1'],
    ['guard.ts', 'export const guard = [auth.login, audit]'],
    ['log.ts', 'export const audit = () => 1'],
    ['wire.ts', 'login()'],
  ])
  const box = (id: string, path: string, symbol: string) => ({ id, label: id, files: [path], ref: { path, symbol }, status: 'guess' as const })
  const arrow = (path: string, symbol: string) => {
    const map: WayMap = {
      version: 1, id: 'm', title: 't', boxes: [box('route', 'route.ts', 'route'), box('auth', 'auth.ts', 'login'), box('log', 'log.ts', 'audit')],
      arrows: [{ from: path === 'guard.ts' ? 'auth' : 'route', to: path === 'guard.ts' ? 'route' : 'auth', ref: { path, symbol }, status: 'guess' }],
    }

    return checkMap(map, sources).arrows[0]!.status
  }
  test('a call where the arrow starts, or the definition where it ends, is right', () => {
    expect(arrow('route.ts', 'login')).toBe('checked')
    expect(arrow('auth.ts', 'login')).toBe('checked')
    expect(arrow('wire.ts', 'login')).toBe('checked')
    // The file is in no end of it and a third box has that name, but the line names an end.
    expect(arrow('guard.ts', 'audit')).toBe('checked')
  })
  test('a place in a third box, or the name of a third box, is not', () => {
    expect(arrow('log.ts', 'audit')).toBe('guess')
    expect(arrow('route.ts', 'audit')).toBe('guess')
  })
})
