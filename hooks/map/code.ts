import { parsers, type Language } from '../vendor/lezer.js'

/**
 * One place in the code where a name stands. `aside`: it is only imported there, or a part of a
 * path. `owners`: the names around it, `classes`: those that are a class or alike.
 */
export type Place = { line: number; kind: 'defined' | 'used' | 'aside'; owners: string[]; classes: string[]; before?: string }

const LANGUAGES: Record<string, Language> = {
  ts: 'ts', mts: 'ts', cts: 'ts', tsx: 'tsx', js: 'jsx', mjs: 'jsx', cjs: 'jsx', jsx: 'jsx', py: 'python', pyi: 'python', java: 'java', go: 'go', rs: 'rust',
  c: 'cpp', h: 'cpp', cc: 'cpp', cpp: 'cpp', cxx: 'cpp', hpp: 'cpp', hh: 'cpp', php: 'php',
}
/** A longer file is not worth the wait. It gets the check by words. */
const MOST_CHARS = 400_000

/** The files read last. A map names the same few files many times over. */
const MOST_READ = 40
const lately = new Map<string, ReturnType<(typeof parsers)[Language]['parse']>>()
const treeOf = (language: Language, source: string) => {
  const key = `${language}\n${source}`
  const known = lately.get(key)
  if (known) return known
  if (lately.size >= MOST_READ) lately.delete(lately.keys().next().value!)
  const tree = parsers[language].parse(source)
  lately.set(key, tree)

  return tree
}

const isName = (node: string) => /(Identifier|Name|Definition)$/.test(node)
const isString = (node: string) => /^(Raw|Format|Template)?String(Literal)?$|^TextBlock$|^CharLiteral$|^Heredoc/.test(node)
const isComment = (node: string) => /Comment$/.test(node)
/** Names in here are handed in or brought in, not defined. */
const BRINGS = /Import|Param|^Use|NamespaceUse|Annotation|Superclass|Extends|BaseClause|Superinterfaces/
const IMPORTS = /Import|^Use|NamespaceUse/
const DEFINES = /(Declaration|Definition|Declarator|Spec|Specifier|Item|Decl|Constant|Enumerator|Variant)$/
const DEFINED = /^(\w*Definition|DefName|BoundIdentifier)$/
const CLASS = /^(Class|Interface|Trait|Struct|Enum|Record|Impl|Type)(Declaration|Definition|Specifier|Item|Spec)$/

const plain = (name: string) => name.replace(/^[$#@]+/, '')
const unquoted = (text: string) => /^[A-Za-z]{0,3}#*(["'`]{1,3})([^]*?)\1#*$/.exec(text)?.[2]

export const languageOf = (path: string): Language | undefined => LANGUAGES[/\.(\w+)$/.exec(path)?.[1]?.toLowerCase() ?? '']

type Frame = { node: string; own: string[]; isClass: boolean; hasName: boolean }

/**
 * Where `name` stands in the code, and where `whole` is a complete string. Words in
 * comments and in sentences do not count. `undefined`: not a language or a file it can judge.
 */
export const readPlaces = (path: string, source: string, name: string, whole: readonly string[]): Place[] | undefined => {
  const language = languageOf(path)
  if (language === undefined || source.length > MOST_CHARS) return undefined
  const wanted = plain(name)
  const found = new Map<number, Place>()
  const stack: Frame[] = []
  let isBroken = false
  let [line, counted] = [1, 0]
  const lineAt = (at: number) => {
    if (at < counted) [line, counted] = [1, 0]
    for (let i = source.indexOf('\n', counted); i >= 0 && i < at; i = source.indexOf('\n', i + 1)) line++
    counted = at

    return line
  }
  const around = (): Pick<Place, 'owners' | 'classes'> => ({
    owners: stack.flatMap(frame => frame.own),
    classes: stack.flatMap(frame => (frame.isClass ? frame.own : [])),
  })

  treeOf(language, source).iterate({
    enter: node => {
      const parent = stack.at(-1)
      stack.push({ node: node.name, own: [], isClass: CLASS.test(node.name), hasName: false })
      if (node.name === '⚠') isBroken = true
      if (isComment(node.name)) return
      if (isString(node.name)) {
        const text = unquoted(source.slice(node.from, node.to))
        const isPart = text !== undefined && !/\s/.test(text) && text.includes('/') && text.split('/').some(part => plain(part) === wanted)
        const isImported = stack.some(frame => IMPORTS.test(frame.node))
        if (text !== undefined && (whole.includes(text) || (isPart && !isImported)))
          found.set(node.from, { line: lineAt(node.from), kind: whole.includes(text) ? 'used' : 'aside', ...around() })

        return
      }
      if (!isName(node.name) || node.to - node.from > 200) return
      const text = source.slice(node.from, node.to)
      if (!/^[\p{L}\p{N}_$#@]+$/u.test(text)) return
      const isBrought = stack.slice(-5).some(frame => BRINGS.test(frame.node))
      const isFirst = parent !== undefined && !parent.hasName
      // Go names the type of a method in its receiver, Rust on the block around it.
      const receiver = stack.findIndex(frame => frame.node === 'MethodDecl')
      if (node.name === 'TypeName' && receiver >= 0 && !stack[receiver]!.hasName) {
        stack[receiver]!.own.push(text)
        stack[receiver]!.isClass = true
      }
      if (parent?.node === 'ImplItem') parent.own.push(text)
      const isType = /^Type(Name|Identifier)$/.test(node.name) && !CLASS.test(parent?.node ?? '') && !/Item$|Alias|TypeDefinition/.test(parent?.node ?? '')
      const isDefined =
        !isBrought && !isType && parent?.node !== 'ImplItem' &&
        (DEFINED.test(node.name) || (isFirst && (DEFINES.test(parent.node) || parent.node === 'AssignStatement')) || (parent?.node === 'MethodDecl' && node.name === 'FieldName'))
      const [, before] = /([\p{L}\p{N}_$]+)\s*(?:\(\))?\s*(?:\.|\?\.|!\.|::|->)\s*$/u.exec(source.slice(Math.max(0, node.from - 80), node.from)) ?? []
      if (plain(text) === wanted) {
        const { owners, classes } = around()
        // `void Shop::pay() {` defines a method outside its class.
        const isScoped = before !== undefined && stack.some(frame => frame.node === 'FunctionDeclarator')
        found.set(node.from, {
          line: lineAt(node.from), kind: isDefined || isScoped ? 'defined' : stack.some(frame => IMPORTS.test(frame.node)) ? 'aside' : 'used',
          owners, classes: isScoped ? [...classes, before] : classes, ...(before === undefined ? {} : { before }),
        })
      }
      if (parent && !isType) {
        parent.hasName = true
        if (isDefined && isFirst) parent.own.push(text)
      }
    },
    leave: () => void stack.pop(),
  })

  return found.size === 0 && isBroken ? undefined : [...found].sort(([a], [b]) => a - b).map(([, place]) => place)
}

/** A function in the code, as offsets: where it starts, where its body starts, where it ends. */
export type Func = { from: number; body: number; to: number }

const FUNCTION = /^(Function(Declaration|Expression|Definition|Decl|Literal)|ArrowFunction|LambdaExpression|Method(Declaration|Decl))$/

/** Every function in a file, the outer ones first. `undefined`: not a language or a file it can judge. */
export const readFunctions = (path: string, source: string): Func[] | undefined => {
  const language = languageOf(path)
  if (language === undefined || source.length > MOST_CHARS) return undefined
  const found: Func[] = []
  const stack: { node: string; from: number; to: number; last?: { node: string; from: number }; hasParams: boolean }[] = []
  treeOf(language, source).iterate({
    enter: ({ name, from, to }) => {
      const parent = stack.at(-1)
      if (parent) {
        parent.last = { node: name, from }
        if (name === 'ParamList') parent.hasParams = true
      }
      stack.push({ node: name, from, to, hasParams: false })
    },
    leave: () => {
      const { node, from, to, last, hasParams } = stack.pop()!
      const isBare = node === 'ArrowFunction' || node === 'LambdaExpression'
      // `{ charge() {} }` is a property with parameters.
      if (last && (isBare || /^(Block|Body)$/.test(last.node)) && (FUNCTION.test(node) || (node === 'Property' && hasParams))) found.push({ from, body: last.from, to })
    },
  })

  return found.sort((a, b) => a.from - b.from || b.to - a.to)
}
