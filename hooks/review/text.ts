import type { Box, FileChange, Review, WayMap } from '../../types'
import { layoutMap } from '../map/layout'
import { painted } from '../map/paint'
import { plainText } from '../map/render'
import { cells, cut } from '../map/width'

const START = '<!-- youarehere:start -->'
const END = '<!-- youarehere:end -->'
/** What GitHub shows of a code block without a scroll bar. */
const COLUMNS = 96
/** GitHub's own limit for a description. */
export const MOST_TEXT = 65_536

/** An empty comment after the sign keeps GitHub from notifying a person or linking an issue. */
const quiet = (text: string) =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/[@#](?=[\w-])/g, '$&<!-- -->')
const plain = (text: string) => quiet(text.replace(/[\\`*_[\]~|]/g, '\\$&'))
const code = (path: string) => {
  const fence = '`'.repeat(Math.max(0, ...[...path.matchAll(/`+/g)].map(run => run[0].length)) + 1)

  return path.includes('`') ? `${fence} ${path} ${fence}` : `${fence}${path}${fence}`
}

const many = (n: number) => `${n} ${n === 1 ? 'file' : 'files'}`
const sum = (files: readonly FileChange[]) =>
  `+${files.reduce((n, file) => n + file.added, 0)} −${files.reduce((n, file) => n + file.gone, 0)}`
const WORDS = { new: 'new', change: 'changed', removed: 'removed', renamed: 'renamed' }

/** The map in the terminal's own characters: what happened to each box stands in it. */
export const drawnText = (map: WayMap, review: Review): string => {
  const foot = (box: Box, max: number) => {
    const change = review.changes.find(one => one.box === box.id)

    if (change === undefined) return cut('not changed', max)
    const long = `${WORDS[change.kind]} · ${many(change.files.length)}`

    // In a crowded row the number is worth more than the word after it.
    return cells(long) <= max ? long : cut(`${WORDS[change.kind]} · ${change.files.length}`, max)
  }
  const layout = layoutMap(map, COLUMNS, foot)

  return layout ? painted(layout, box => box.status === 'guess') : plainText({ map, review }).join('\n')
}

/** Its data, for a You Are Here elsewhere. Nothing in it can end the comment it stands in. */
const dataOf = (map: WayMap, review: Review): string => {
  const { base, from, head, files, changes, routine, missing, strays } = review
  const json = JSON.stringify({
    v: 1, title: map.title, boxes: map.boxes, arrows: map.arrows,
    review: { base, from, head, files, changes, routine, missing, ...(strays ? { strays } : {}) },
  })

  return `<!-- youarehere:data ${json.replace(/[<>]|--/g, found => [...found].map(c => `\\u00${c.charCodeAt(0).toString(16)}`).join(''))} -->`
}

/** The whole block for a pull request, at most `most` characters long. */
export const reviewText = (map: WayMap, review: Review, most = MOST_TEXT): string => {
  const known = new Map(review.files.map(file => [file.path, file]))
  const built = (hasFiles: boolean, hasData: boolean): string => {
    const group = (title: string, note: string, words: string, paths: readonly string[]) => {
      const files = paths.map(path => known.get(path)!)
      const rows = files.map(({ path, was, kind, added, gone }) =>
        `- ${code(path)} ${kind === 'change' ? '' : `${WORDS[kind]}${was === undefined ? '' : ` from ${code(was)}`}, `}+${added} −${gone}`)

      return [
        '<details>',
        `<summary><b>${quiet(title)}</b> · ${note}${many(paths.length)} · ${sum(files)}</summary>`,
        '',
        ...(words === '' ? [] : [plain(words), '']),
        ...(hasFiles ? [...rows, ''] : []),
        '</details>',
      ].join('\n')
    }
    const kinds = (['new', 'change', 'renamed', 'removed'] as const)
      .map(kind => [kind, review.files.filter(file => file.kind === kind).length] as const)
      .filter(([, count]) => count > 0)
    const label = (id: string) => map.boxes.find(box => box.id === id)?.label ?? id
    const loose = (title: string, paths: readonly string[]) =>
      paths.length === 0 ? [] : [`**${title}:** ${hasFiles ? paths.map(code).join(', ') : many(paths.length)}`]
    const hasGuess = map.boxes.some(box => box.status === 'guess')

    return [
      START,
      `### Map of the changes: ${plain(map.title)}`,
      `${many(review.files.length)} against ${code(review.base)}: ${kinds.map(([kind, count]) => `${count} ${WORDS[kind]}`).join(', ')}.`,
      ['```text', drawnText(map, review).replace(/```/g, "'''"), '```'].join('\n'),
      ...review.changes.map(change => group(label(change.box), `${WORDS[change.kind]} · `, change.why, change.files)),
      ...(review.routine.length > 0 ? ['**Also changed**', ...review.routine.map(one => group(one.label, '', '', one.files))] : []),
      ...loose('Not on the map', review.missing),
      ...(review.strays ? loose(`Outside the approved plan “${plain(review.strays.plan)}”`, review.strays.files) : []),
      ...(hasFiles ? [] : ['The file lists are left out, because GitHub does not take a longer text.']),
      `<sub>Drawn by You Are Here at ${code(review.head.slice(0, 9))}. The files and counts come from git; the groups and the words are Claude’s.${hasGuess ? ' A dashed box is a guess.' : ''}</sub>`,
      ...(hasData ? [dataOf(map, review)] : []),
      END,
    ].join('\n\n')
  }
  for (const [hasFiles, hasData] of [[true, true], [true, false], [false, false]] as const) {
    const text = built(hasFiles, hasData)
    if (text.length <= most || !hasFiles) return text
  }

  return ''
}

/** Puts the block into a description, in the place of the last one. All other words stay. */
export const putIn = (body: string, block: string): { body: string; isReplacing: boolean } | { error: string } => {
  const text = body.replace(/\r\n/g, '\n')
  const [starts, ends] = [START, END].map(mark => text.split(mark).length - 1)
  if (starts === 0 && ends === 0) return { body: text.trim() === '' ? block : `${text.trimEnd()}\n\n${block}`, isReplacing: false }
  const [from, to] = [text.indexOf(START), text.indexOf(END)]
  if (starts !== 1 || ends !== 1 || to < from)
    return { error: 'The marks around the last You Are Here map in this description are damaged. Remove what is left of it, then try again.' }

  return { body: text.slice(0, from) + block + text.slice(to + END.length), isReplacing: true }
}
