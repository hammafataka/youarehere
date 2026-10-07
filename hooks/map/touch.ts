import type { Touch } from '../../types'

/** Claude has moved on: a file it changed is done, one it only looked at is as before. */
export const atRest = (list: readonly Touch[]): Touch[] =>
  list.flatMap(one => (one.kind === 'done' || one.isChanged ? [{ path: one.path, kind: 'done' as const }] : []))

export const withTouch = (list: readonly Touch[], paths: readonly string[], kind: Touch['kind']): Touch[] => {
  const old = atRest(list)

  return [
    ...old.filter(one => !paths.includes(one.path)),
    ...paths.map(path => ({ path, kind, ...(kind !== 'done' && old.some(one => one.path === path) ? { isChanged: true as const } : {}) })),
  ]
}

const isPart = (char: string | undefined) => char !== undefined && /[\w.-]/.test(char)

const holds = (text: string, part: string) => {
  for (let at = text.indexOf(part); at >= 0; at = text.indexOf(part, at + 1))
    if (!isPart(text[at - 1]) && !(isPart(text[at + part.length]) && !/^\.(\s|$)/.test(text.slice(at + part.length)))) return true

  return false
}

/** The files a command names: by path, or by a name that only one of them has. */
export const namedIn = (command: string, files: readonly string[]): string[] => {
  const nameOf = (file: string) => file.slice(file.lastIndexOf('/') + 1)

  return files.filter(
    file =>
      holds(command, file) ||
      (files.filter(other => nameOf(other) === nameOf(file)).length === 1 && holds(command, nameOf(file))),
  )
}
