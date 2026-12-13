import type { Elements } from 'claude-code'

import type { Board, Box, Change, Ran, Run, Step, Touch, View, WayMap } from '../../types'
import { boxesOf, broughtBy, cameWith, chosen, stepOf } from './board'
import { staleWords } from './saved'
import { layoutMap, whereOf, type Layout, type Placed } from './layout'
import { layoutSteps, wrapped, type Sequence } from './sequence'
import { cells, cut, pad } from './width'

/** Blue: Claude is here, or this will change. Always beside a word. */
const BLUE = 'suggestion'
/** Orange: Wayfence needs the person. */
const ORANGE = 'warning'

export type Acts = {
  select: (id: string) => Promise<unknown>
  open: () => Promise<unknown>
  why: () => Promise<unknown>
  startSaying: () => Promise<unknown>
  say: (words: string) => Promise<unknown>
  stopSaying: () => Promise<unknown>
  approve: () => Promise<unknown>
  copy: () => Promise<unknown>
  post: () => Promise<unknown>
  refresh: () => Promise<unknown>
  zoom: () => Promise<unknown>
  back: () => Promise<unknown>
  walk: (by: number) => Promise<unknown>
  prepare: () => Promise<unknown>
}

/** A box that stands for code has an inside that can be drawn. */
export const hasInside = (box: Box): boolean => box.status === 'checked' && box.files.length > 0

/** Where the person is: the map at the top, then each box they went into. */
export const wayTo = ({ map, trail = [] }: Pick<View, 'map' | 'trail'>): string => {
  const [top] = trail
  if (!top) return map?.title ?? ''

  return [top.map.title, ...trail.map(step => step.map.boxes.find(box => box.id === step.box)?.label ?? step.box)].join(' > ')
}

export type Scene = {
  view: View
  touches: readonly Touch[]
  open: readonly string[]
  /** The approved plan's name, while its fence is on. */
  fence?: string
  columns: number
  isTerminal: boolean
  /** Whether the map has the keyboard. */
  isFocused: boolean
  /** Boxes of this map whose inside is drawn already. */
  ready: ReadonlySet<string>
  /** How far the drawing of all insides is, while it runs. */
  preparing?: { done: number; all: number }
}

export const boxKey = (id: string) => `box:${id}`
export const idOfKey = (key: string | undefined): string | undefined =>
  key?.startsWith('box:') ? key.slice(4) : undefined

/** Where a box's change stands: in a plan, or in what a branch changed. */
export type Marks = Pick<View, 'plan' | 'review' | 'run'>

export const changeOf = ({ plan, review }: Marks, id: string): Change | undefined =>
  (plan ?? review)?.changes.find(change => change.box === id)

/** Everything a box stands for: its own files and those its change lists. */
export const filesOf = (box: Box, marks: Marks): string[] => [
  ...new Set([...box.files, ...(changeOf(marks, box.id)?.files ?? [])]),
]

/** A planned new file cannot exist yet, so its box is no guess. */
export const isNewBox = ({ plan }: Marks, box: Box) => plan !== undefined && changeOf({ plan }, box.id)?.kind === 'new'

export const isGuess = (marks: Marks, box: Box) => box.status === 'guess' && !isNewBox(marks, box)

/** A plan says what will happen, a branch what has. */
const wordFor = ({ plan }: Marks, change: Change | undefined): string =>
  change === undefined ? '' : plan === undefined && change.kind === 'change' ? 'changed' : change.kind

const footFor = (marks: Marks) => (box: Box, max: number) => whereOf(box, max) || (isGuess(marks, box) ? 'a guess' : '')

/** What Claude does in each box now; the last touch of a box wins. */
export const activity = (view: View, touches: readonly Touch[]): Map<string, Touch['kind']> => {
  const now = new Map<string, Touch['kind']>()
  for (const touch of touches)
    for (const box of view.map?.boxes ?? [])
      if (filesOf(box, view).includes(touch.path)) now.set(box.id, touch.kind)

  return now
}

export const layoutFor = (view: View, columns: number): Layout | undefined =>
  view.map && !view.map.steps ? layoutMap(view.map, columns, footFor(view), view.board !== undefined) : undefined

/** The order that Tab and the arrow keys walk the boxes in. */
export const orderOf = (view: View, columns: number): string[] =>
  (layoutFor(view, columns)?.boxes.map(one => one.box) ?? view.map?.boxes ?? []).map(box => box.id)

const edge = (width: number, left: string, right: string, line: string, word: string, ports: readonly number[], end = '') => {
  const row = Array.from({ length: width - 2 }, (_, i) => (ports.includes(i + 1) ? '┬' : line))
  const title = word === '' ? '' : `${line} ${word} `

  const tail = end === '' ? '' : ` ${end} ${line}`
  const rest = row.slice(cells(title), row.length - cells(tail)).join('')

  return cells(title) + cells(tail) > width - 2 ? left + title + row.slice(cells(title)).join('') + right : left + title + rest + tail + right
}

/** A box, border and all. */
export const boxRows = (one: Placed, words: { top: string; bottom: string; end?: string }, isLoose: boolean, ports: readonly number[]) => {
  const [line, side] = isLoose ? ['╌', '╎'] : ['─', '│']
  const inner = one.width - 4

  return [
    edge(one.width, '┌', '┐', line, words.top, [], words.end),
    ...one.rows.map(row => `${side} ${pad(row, inner)} ${side}`),
    edge(one.width, '└', '┘', line, words.bottom, ports),
  ]
}

/** The map as plain text: for the desktop, a very narrow pane, and failures. */
export const plainRow = (map: WayMap, box: Box, marks: Marks): string => {
  const to = map.arrows.filter(a => a.from === box.id).map(a => map.boxes.find(b => b.id === a.to)?.label ?? a.to)
  const change = changeOf(marks, box.id)
  const isLoose = isGuess(marks, box)

  return [
    isLoose ? '?' : change === undefined ? '·' : { new: '+', change: '~', removed: '-' }[change.kind],
    box.label,
    isLoose ? '(a guess)' : `(${[wordFor(marks, change), whereOf(box, 40)].filter(Boolean).join(', ')})`,
    ...(to.length > 0 ? [`→ ${to.join(', ')}`] : []),
  ].join(' ')
}

/** What a recorded run says about a box. Nothing where nobody counted. */
const ranWord = (one: Ran | undefined): string => (one === undefined ? '' : !one.isRun ? 'not run' : one.times === undefined ? 'ran' : `ran ${one.times}×`)

export const runLine = (map: WayMap, run: Run): string => {
  const marks = map.boxes.map(box => run.boxes[box.id])
  const unknown = marks.filter(one => one === undefined).length

  return (
    `Recorded: ${run.command}${run.exit === 0 ? '' : ` (it failed, exit ${run.exit})`}. ` +
    `${marks.filter(one => one?.isRun).length} of ${marks.length} boxes ran${unknown > 0 ? `, ${unknown} could not be recorded` : ''}.`
  )
}

/** Beside the step the person looks at, as a colour alone is not enough. */
const HERE = '●'
/** On a box that opens at once. */
const READY = 'ready'
const stepWord = (step: number, isHere: boolean) => (step < 0 ? '' : `${isHere ? `${HERE} ` : ''}step ${step + 1}`)

/** All that a board says about where the person is: the step, the box, what was said, and where it is in the code. */
const boardWords = (view: View, board: Board, box: Box) => {
  const map = view.map!
  const at = stepOf(board)
  const isOwn = cameWith(board, map.boxes.indexOf(box)) === at
  const place = isGuess(view, box) ? GUESS : [whereOf(box, 60), leadsTo(map, box, view)].filter(Boolean).join(' · ')

  return {
    heading: `${HERE} Step ${at + 1} of ${board.steps.length}${isOwn ? ` · ${box.label}` : ''}`,
    said: board.steps[at]?.words ?? '',
    place: isOwn ? place : `${box.label} · ${place}`,
    stale: staleLine(view, box),
  }
}

/** Rows of the panel under a board: those of its longest step, so that the map stays where it is. */
const panelRows = (view: View, columns: number): number => {
  const { map, board } = view
  if (!map || !board) return 0
  const tall = board.steps.flatMap((_, at) =>
    boxesOf(map, board, at).map(id => {
      const words = boardWords(view, { ...board, at }, map.boxes.find(box => box.id === id)!)

      return Object.values(words).reduce((sum, text) => sum + wrapped(text, columns).length, 0)
    }),
  )

  // The line above, and an empty row before the keys.
  return Math.max(0, ...tall) + 2
}

export const plainText = (view: View): string[] => {
  const { map, board } = view
  if (!map) return ['No map yet.']
  const name = (id: string) => map.boxes.find(b => b.id === id)?.label ?? id

  return [
    map.title,
    ...map.boxes.map((box, i) => (board ? `${stepWord(cameWith(board, i), false)}  ` : '') + plainRow(map, box, view)),
    ...(board ?? { steps: [] }).steps.map((step, i) => `Step ${i + 1} of ${board!.steps.length}: ${step.words}`),
    ...(view.failure ? [view.failure] : []),
    ...(map.steps ?? []).map((s, i) => `${i + 1}. ${name(s.from)} → ${name(s.to)}: ${s.label}`),
  ]
}

const colourOf = (kind: Change['kind'] | undefined, doing: Touch['kind'] | undefined) =>
  (doing !== undefined && doing !== 'done') || kind !== undefined ? BLUE : undefined

export const drawPane = (ui: Elements['terminal'], scene: Scene, acts: Acts) => {
  const { Box: Row, Text, Button, Input } = ui
  const { view, touches, columns } = scene
  const { plan, review, board, map } = view
  const doing = activity(view, touches)

  const stateWord =
    plan === undefined ? '' : plan.state === 'draft' ? (view.asked === undefined ? 'not approved' : 'change sent · not approved') : plan.state
  const header = (
    <Row flexDirection="row" justifyContent="space-between" width={columns}>
      <Text bold wrap="truncate-end">
        {plan ? `plan: ${plan.name}` : review ? `changes: ${map?.title}` : map || view.trail ? `map: ${wayTo(view)}` : 'Wayfence'}
      </Text>
      <Row flexDirection="row" flexShrink={0}>
        {review && <Text dimColor>{`${review.pull ? `#${review.pull.number} · ` : ''}${review.files.length} files against ${review.base}`}</Text>}
        {staleWords(view.stale) !== '' && <Text color={ORANGE}>{staleWords(view.stale)}</Text>}
        {stateWord !== '' && <Text color={plan?.state === 'draft' ? ORANGE : undefined}>{stateWord}</Text>}
        {scene.fence === undefined && plan?.state === 'approved' && <Text dimColor> · fence off</Text>}
        {scene.fence !== undefined && (
          <Text color={BLUE}>{`${stateWord === '' && !review && !view.stale ? '' : ' · '}fence on${scene.fence === plan?.name ? '' : ` (${scene.fence})`}`}</Text>
        )}
      </Row>
    </Row>
  )
  if (!map)
    return (
      <Row flexDirection="column">
        {header}
        <Text dimColor>{view.waiting ? `Claude is working on: ${view.waiting}${scene.preparing ? ` (${scene.preparing.done} of ${scene.preparing.all} insides drawn)` : ''}` : 'No map yet. Try /map how does login work'}</Text>
        {view.trail && <Row flexDirection="row"><Button key="back" plain hotkey="b" autoFocus onPress={() => acts.back()}>back up</Button></Row>}
      </Row>
    )

  const selected = chosen(view)
  const drawn = scene.isTerminal ? layoutFor(view, columns) : undefined
  const sequence = scene.isTerminal ? layoutSteps(map, columns) : undefined
  const ready = (id: string) => (view.mode === undefined && selected?.id === id ? ({ autoFocus: true } as const) : {})

  const here = board ? stepOf(board) : -1
  /** The step a box came with, from 0. */
  const stepWith = (id: string) => (board ? cameWith(board, map.boxes.findIndex(box => box.id === id)) : -1)
  /** On a board only the step the person looks at stands out. */
  const spoken = new Set(board ? boxesOf(map, board, here) : [])
  const [firstLit, afterLit] = board ? broughtBy(board, here, 'arrows') : [0, 0]
  const isLit = (arrow: number) => arrow >= firstLit && arrow < afterLit
  const card = (one: Placed, lines: readonly string[]) => {
    const change = changeOf(view, one.box.id)
    const step = stepWith(one.box.id)
    const now = doing.get(one.box.id)
    const stale = view.stale?.[one.box.id]
    const ran = view.run?.boxes[one.box.id]
    const colour = colourOf(change?.kind, now) ?? (stale ? ORANGE : (board ? step === here : ran?.isRun) ? BLUE : undefined)
    const isDim = board ? colour === undefined && !spoken.has(one.box.id) : ran?.isRun === false
    const last = [...(lines[one.y + one.rows.length + 1] ?? '')]
    const ports = last.flatMap((c, x) => (c !== ' ' && x > one.x && x < one.x + one.width - 1 ? [x - one.x] : []))
    const rows = boxRows(one, { top: step >= 0 ? stepWord(step, step === here) : wordFor(view, change), bottom: now ?? stale ?? ranWord(ran), end: scene.ready.has(one.box.id) ? READY : '' }, isGuess(view, one.box), ports)

    return (
      <Row width={one.width + 1} height={rows.length} flexShrink={0}>
        <Button key={boxKey(one.box.id)} plain label={one.box.label} {...ready(one.box.id)} onPress={() => acts.select(one.box.id)}>
          <Row flexDirection="column">
            {rows.map(row => (
              <Text color={colour} dimColor={isDim} bold={selected?.id === one.box.id} wrap="truncate-end">
                {row}
              </Text>
            ))}
          </Row>
        </Button>
      </Row>
    )
  }
  /** The arrows of one row from one column to another, those of the step the person looks at in blue. */
  const arrows = (size: Layout | Sequence, y: number, from: number, to: number) => {
    const line = (size.lines[y] ?? '').padEnd(to).slice(from, to)

    return (
      <Text wrap="truncate-end">
        {board && 'owners' in size
          ? partsOf(line, x => size.owners.get(y * size.width + from + x)?.some(isLit) ?? false).map(part => (
            <Text color={part.isLit ? BLUE : undefined} dimColor={!part.isLit}>{part.text}</Text>
          ))
          : line}
      </Text>
    )
  }
  const rowsBetween = (from: number, to: number) => Array.from({ length: Math.max(0, to - from) }, (_, i) => from + i)
  /**
   * Each row of boxes with the arrows that pass between them, and the arrows below it. Nothing lies on top of
   * anything else: the terminal does not scroll what does, so boxes and arrows would come apart.
   */
  const canvas = (size: Layout | Sequence) => {
    const tops = [...new Set(size.boxes.map(one => one.y))].sort((a, b) => a - b)
    const beside = (top: number, tall: number, from: number, to: number) =>
      to > from && (
        <Row flexDirection="column" width={to - from} flexShrink={0}>
          {rowsBetween(top, top + tall).map(y => arrows(size, y, from, to))}
        </Row>
      )

    return (
      <Row flexDirection="column" width={size.width} flexShrink={0}>
        {tops.flatMap((top, i) => {
          const row = size.boxes.filter(one => one.y === top).sort((a, b) => a.x - b.x)
          const tall = Math.max(...row.map(one => one.rows.length + 2))
          let x = 0

          return [
            <Row flexDirection="row" height={tall} flexShrink={0}>
              {row.flatMap(one => {
                const from = x
                x = one.x + one.width

                return [beside(top, tall, from, one.x - 1), card(one, size.lines)]
              })}
              {beside(top, tall, x, size.width)}
            </Row>,
            ...rowsBetween(top + tall, tops[i + 1] ?? size.height).map(y => arrows(size, y, 0, size.width)),
          ]
        })}
      </Row>
    )
  }
  const list = () => (
    <Row flexDirection="column">
      {map.boxes.map(box => {
        const now = doing.get(box.id)

        return (
          <Button key={boxKey(box.id)} plain {...ready(box.id)} onPress={() => acts.select(box.id)}>
            {cut((board ? `${stepWord(stepWith(box.id), stepWith(box.id) === here)}  ` : '') + plainRow(map, box, view), Math.max(8, columns - 10)) + (now ? ` ${now}` : view.stale?.[box.id] ? ` ${view.stale[box.id]}` : view.run?.boxes[box.id] ? ` ${ranWord(view.run.boxes[box.id])}` : '') + (scene.ready.has(box.id) ? ` ${READY}` : '')}
          </Button>
        )
      })}
      {(map.steps ?? []).map((step, i) => (
        <Text>{stepLine(map, step, i)}</Text>
      ))}
    </Row>
  )

  const known = new Set(map.boxes.flatMap(box => filesOf(box, view)))
  const stray = touches.filter(touch => !known.has(touch.path)).at(-1)
  const change = selected && changeOf(view, selected.id)
  const words = board && selected && here >= 0 ? boardWords(view, board, selected) : undefined
  /** The line above the panel fills up as the steps go by. */
  const gone = board ? Math.round((columns * (here + 1)) / Math.max(1, board.steps.length)) : 0
  const hint = '↑ ↓ walk through'
  /** Says who has the keyboard. Both are as wide, so the keys do not jump when it moves. */
  const keys = scene.isFocused ? 'esc to type in the chat     ' : 'ctrl+x tab to use these keys'
  // The arrow keys walk in the terminal. Elsewhere there are none.
  const next = !scene.isTerminal && board && here < board.steps.length - 1 && <Button key="next" plain hotkey="n" onPress={() => acts.walk(1)}>next step</Button>
  const edit = <Button key="edit" plain hotkey="e" onPress={() => acts.startSaying()}>change</Button>
  const why = <Button key="why" plain hotkey="w" onPress={() => acts.why()}>why</Button>
  const open = <Button key="open" plain hotkey="o" onPress={() => acts.open()}>open</Button>
  const previous = !scene.isTerminal && board && here > 0 && <Button key="previous" plain hotkey="p" onPress={() => acts.walk(-1)}>previous step</Button>

  return (
    <Row flexDirection="column">
      {header}
      <Row overflowY="scroll" paddingRight={drawn || sequence ? 0 : 1}>
        {sequence ? canvas(sequence) : drawn ? canvas(drawn) : list()}
      </Row>
      {view.running && <Text dimColor>{`Running: ${view.running}`}</Text>}
      {view.failure && <Text color={ORANGE}>{view.failure}</Text>}
      {view.run && <Text dimColor>{runLine(map, view.run)}</Text>}
      {stray && <Text dimColor>{`Also ${stray.kind === 'done' ? 'touched' : stray.kind}: ${stray.path}`}</Text>}
      {review?.pull?.isUnread && (
        <Text color={ORANGE}>{`Nothing is checked: the commit of this map is not here. Run git fetch origin pull/${review.pull.number}/head`}</Text>
      )}
      {review && review.missing.length > 0 && (
        <Text color={ORANGE}>{`Changed, but not on the map: ${review.missing.join(', ')}`}</Text>
      )}
      {scene.open.length > 0 && (
        <Text color={ORANGE}>{`Outside the plan, not accepted: ${scene.open.join(', ')}`}</Text>
      )}
      {words && (
        <Row flexDirection="column" height={panelRows(view, columns)} flexShrink={0}>
          <Text wrap="truncate-end">
            <Text color={BLUE}>{'━'.repeat(gone)}</Text>
            <Text dimColor>{'─'.repeat(columns - gone)}</Text>
          </Text>
          <Row flexDirection="row" justifyContent="space-between" width={columns}>
            <Text bold color={BLUE} wrap="truncate-end">{words.heading}</Text>
            {scene.isTerminal && cells(words.heading) + cells(hint) + 2 <= columns && <Text dimColor>{hint}</Text>}
          </Row>
          <Text>{words.said}</Text>
          <Text dimColor>{words.place}</Text>
          {words.stale !== '' && <Text color={ORANGE}>{words.stale}</Text>}
        </Row>
      )}
      {selected && !words && (
        <Text>
          <Text bold>{selected.label}</Text>
          {` > ${detail(map, selected, change, view)}`}
        </Text>
      )}
      {selected && !words && staleLine(view, selected) !== '' && <Text color={ORANGE}>{staleLine(view, selected)}</Text>}
      {change && <Text dimColor>{change.files.join(', ')}</Text>}
      {view.mode === 'say' && selected ? (
        <Row flexDirection="row">
          <Input
            key="say"
            label={`Change ${cut(selected.label, 16)}`}
            placeholder="what should be different?"
            submitLabel="send"
            autoFocus
            onSubmit={words => void (words.trim() === '' ? acts.stopSaying() : acts.say(words))}
          />
        </Row>
      ) : (
        <Row flexDirection="row" flexWrap="wrap" columnGap={2}>
          {next}
          {previous}
          {board ? [open, why, edit] : [edit, why, open]}
          {!plan && !review && <Button key="zoom" plain hotkey="z" onPress={() => acts.zoom()}>go inside</Button>}
          {!plan && !review && (scene.preparing || map.boxes.some(box => hasInside(box) && !scene.ready.has(box.id))) && (
            <Button key="prepare" plain hotkey="i" onPress={() => acts.prepare()}>
              {scene.preparing ? `stop drawing insides (${scene.preparing.done} of ${scene.preparing.all})` : 'draw all insides'}
            </Button>
          )}
          {view.trail && <Button key="back" plain hotkey="b" onPress={() => acts.back()}>back up</Button>}
          {view.stale && <Button key="refresh" plain hotkey="r" onPress={() => acts.refresh()}>update the map</Button>}
          {review && !review.pull && <Button key="copy" plain hotkey="c" onPress={() => acts.copy()}>copy as text</Button>}
          {review && !review.pull && <Button key="post" plain hotkey="p" onPress={() => acts.post()}>put in pull request</Button>}
          {plan?.state === 'draft' && (
            <Button key="approve" plain hotkey="a" onPress={() => acts.approve()}>approve</Button>
          )}
          {scene.isTerminal && <Row flexShrink={0}><Text dimColor>{keys}</Text></Row>}
        </Row>
      )}
    </Row>
  )
}

export const stepLine = (map: WayMap, step: Step, i: number): string => {
  const name = (id: string) => map.boxes.find(b => b.id === id)?.label ?? id

  return `${i + 1}. ${name(step.from)} → ${name(step.to)}: ${step.label}${step.status === 'guess' ? ' (a guess)' : ''}`
}

/** Rows the words about a box need at most, so the pane opens tall enough. */
export const footerRows = (view: View, columns: number): number =>
  (view.run && view.map ? wrapped(runLine(view.map, view.run), columns).length : view.failure ? wrapped(view.failure, columns).length : view.running ? 1 : 0) +
  (view.board ? panelRows(view, columns) : Math.max(
    2,
    ...(view.map?.boxes ?? []).map(box => {
      const change = changeOf(view, box.id)

      return (
        wrapped(`${box.label} > ${detail(view.map!, box, change, view)}`, columns).length +
        (change ? wrapped(change.files.join(', '), columns).length : 0)
      )
    }),
  ))

const GUESS = 'a guess: Wayfence could not find this in the code'

const staleLine = ({ stale }: View, box: Box): string => {
  const how = stale?.[box.id]

  return how === undefined ? '' : how === 'gone' ? 'Its place in the code is gone.' : 'Its code changed since this map was drawn.'
}

/** A row of arrows cut where it goes from lit to not lit. A gap belongs to what stands before it. */
const partsOf = (line: string, isLitAt: (x: number) => boolean): { text: string; isLit: boolean }[] => {
  const parts: { text: string; isLit: boolean }[] = []
  ;[...line].forEach((glyph, x) => {
    const last = parts.at(-1)
    const isLit = glyph === ' ' ? (last?.isLit ?? false) : isLitAt(x)
    if (last?.isLit === isLit) last.text += glyph
    else parts.push({ text: glyph, isLit })
  })

  return parts
}

/** What the pane says about the selected box: why it changes, else what it leads to. */
export const detail = (map: WayMap, box: Box, change: Change | undefined, marks: Marks): string => {
  if (change) return change.why
  if (isGuess(marks, box)) return GUESS

  return leadsTo(map, box, marks) || (box.ref?.path ?? box.files[0] ?? 'nothing more is known')
}

/** The arrows out of a box, in words. */
const leadsTo = (map: WayMap, box: Box, marks: Marks): string => {
  const name = (id: string) => map.boxes.find(b => b.id === id)?.label ?? id

  return map.arrows.flatMap((arrow, i) => {
    if (arrow.from !== box.id) return []
    const isTaken = marks.run?.arrows[i] ?? undefined

    return [`${arrow.label ? `${arrow.label} ` : ''}→ ${name(arrow.to)}${isTaken === undefined ? '' : isTaken ? ' (taken)' : ' (not taken)'}`]
  }).join(', ')
}
