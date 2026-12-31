/** The tools that `npx` downloads when the project does not have them. */
const FETCHED = ['jest', 'vitest', 'mocha']

/** The tool that a command has `npx` start, where it is one You Are Here knows. */
export const fetched = (command: string): string | undefined => {
  const tool = /^\s*(?:\w+=\S*\s+)*(?:npx|bunx|pnpm\s+dlx)\s+(\S+)/.exec(command)?.[1]

  return tool !== undefined && FETCHED.includes(tool) ? tool : undefined
}

/** Where a tool of the project can be: in this folder, or for a workspace in one above it. */
export const binsOf = (root: string, tool: string): string[] => {
  const parts = root.split('/')

  return parts.slice(1).map((_, i) => `${parts.slice(0, parts.length - i).join('/')}/node_modules/.bin/${tool}`)
}

export const tools = FETCHED

const isTest = (path: string) =>
  /[._-](test|spec)\.[cm]?[jt]sx?$|(^|\/)(__tests__|tests?)\/[^/]+\.[cm]?[jt]sx?$|_test\.go$|(^|\/)(test_[^/]+|[^/]+_test)\.py$/.test(path)

/** Too common to tell which code a test is about. */
const COMMON = ['index', 'main', 'utils', 'types', 'config', 'server', 'client']

/** The names of the map's files, as a test would import them. */
export const namesOf = (files: readonly string[]): string[] => [
  ...new Set(files.filter(file => !isTest(file)).map(file => file.slice(file.lastIndexOf('/') + 1).replace(/\.\w+$/, '')).filter(name => name.length > 3 && !COMMON.includes(name))),
]

/** `path:name` lines of `git grep -o`, as test files, those that name the most of the map first. */
export const testsIn = (found: string): string[] => {
  const names = new Map<string, Set<string>>()
  for (const line of found.split('\n')) {
    const at = line.lastIndexOf(':')
    const path = line.slice(0, at)
    if (at > 0 && isTest(path)) names.set(path, (names.get(path) ?? new Set()).add(line.slice(at + 1)))
  }

  return [...names].sort(([a, x], [b, y]) => y.size - x.size || (a < b ? -1 : 1)).map(([path]) => path)
}

/** How this project runs one test file, as far as its scripts and tools tell. */
export const commandFor = (test: string, scripts: Readonly<Record<string, string>>, has: readonly string[]): string | undefined => {
  if (/\s/.test(test)) return undefined
  const own = Object.entries(scripts).find(([name, body]) => /^[\w:.-]+$/.test(name) && !/&&|[;|]/.test(body) && body.split(/\s+/).some(word => word.replace(/^\.\//, '') === test))
  if (own) return `npm run ${own[0]}`
  if (test.endsWith('.go')) return `go test ./${test.includes('/') ? test.slice(0, test.lastIndexOf('/')) : ''}`
  if (test.endsWith('.py')) return `pytest ${test}`
  if (has.includes('vitest')) return `npx vitest run ${test}`
  if (has.includes('jest')) return `npx jest ${test}`
  if (has.includes('mocha')) return `npx mocha ${test}`

  return Object.values(scripts).some(body => /\bnode\b.*\s--test\b/.test(body)) ? `node --test ${test}` : undefined
}
