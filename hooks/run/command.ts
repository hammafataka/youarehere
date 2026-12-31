/** The tools whose runs can be recorded. */
export type Runner = 'jest' | 'vitest' | 'node' | 'go' | 'pytest'

/** What is really run, and where its report will be. */
export type Recording = { runner: Runner; command: string; env: Record<string, string> }

export const KNOWN = 'Jest, Vitest, Node (also Mocha), Go and pytest'

const quoted = (text: string) => `'${text.replace(/'/g, `'\\''`)}'`

const runnerIn = (command: string): Runner | undefined => {
  const words = command.trim().split(/\s+/).filter(word => !/^\w+=/.test(word) && !['npx', 'bunx', 'exec', 'yarn', 'pnpm', 'npm', 'dlx', 'cross-env', '--'].includes(word))
  const first = words[0]?.replace(/^.*\//, '')
  if (first === 'go') return words[1] === 'test' ? 'go' : undefined
  if (first === 'pytest' || (/^python[\d.]*$/.test(first ?? '') && words.slice(1, 3).join(' ') === '-m pytest')) return 'pytest'
  if (first === 'jest' || first === 'vitest') return first
  if (first === 'node') return words.some(word => /(^|\/)jest(\.js)?$/.test(word)) ? 'jest' : 'node'

  return first === 'mocha' ? 'node' : undefined
}

/**
 * The person's own test command with what makes its runner count. `out` is a
 * folder outside the repo. `scripts` are those of package.json.
 */
export const recording = (
  command: string, scripts: Readonly<Record<string, string>>, out: string, files: readonly string[],
): Recording | { error: string } => {
  if (/[|;&<>`\n]|\$\(/.test(command)) return { error: 'Give one test command alone, without pipes or a second command.' }
  const script = /^\s*(npm|pnpm|yarn)\s+(?:(?:run|run-script)\s+)?([\w:.-]+)/.exec(command)
  const name = script?.[2] === 't' ? 'test' : script?.[2]
  const body = name === undefined ? undefined : scripts[name]
  // What is added goes to the last command of a script.
  const runner = runnerIn(body === undefined ? command : body.split(/&&|;|\|\|?/).at(-1)!)
  if (runner === undefined)
    return { error: `You Are Here can record ${KNOWN}. It does not know the test tool in ${body === undefined ? 'this command' : `the script "${name}": ${body}`}. Try the tool itself, such as /map run npx jest <test file>` }
  const names = [...new Set(files.map(file => file.slice(file.lastIndexOf('/') + 1).replace(/[[\](){}!*+@\\]/g, '?')))]
  const flags = {
    jest: [
      '--coverage', '--coverageReporters=json', `--coverageDirectory=${out}`, '--coveragePathIgnorePatterns=/node_modules/', '--coverageThreshold={}',
      ...names.map(one => `--collectCoverageFrom=**/${one}`),
    ],
    vitest: ['--coverage.enabled=true', '--coverage.reporter=json', '--coverage.reportOnFailure=true', `--coverage.reportsDirectory=${out}`, ...names.map(one => `--coverage.include=**/${one}`)],
    pytest: ['--cov=.', `--cov-report=json:${out}/python.json`],
    go: [`-coverprofile=${out}/go.out`, '-covermode=count', '-coverpkg=./...', '-count=1'],
    node: [],
  }[runner]
  const own = flags.map(quoted).join(' ')
  const whole =
    runner === 'go' && body === undefined
      ? command.replace(/\bgo\s+test\b/, `go test ${own}`)
      : `${command}${own === '' ? '' : `${body !== undefined && script![1] === 'npm' && !/\s--(\s|$)/.test(command) ? ' --' : ''} ${own}`}`

  return { runner, command: whole, env: { CI: 'true', ...(runner === 'node' ? { NODE_V8_COVERAGE: out } : {}), ...(runner === 'pytest' ? { COVERAGE_FILE: `${out}/.coverage` } : {}) } }
}
