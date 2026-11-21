import type { Elements } from 'claude-code'

import type { Board, Box, Change, Ran, Run, Step, Touch, View, WayMap } from '../../types'
import { cameWith, mapAt, shownOf, stepOf } from './board'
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
}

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
  view.map && !view.map.steps ? layoutMap(view.map, columns, footFor(view), shownOf(view)) : undefined

/** The order that Tab and the arrow keys walk the boxes in. */
export const orderOf = (view: View, columns: number): string[] =>
  (layoutFor(view, columns)?.boxes.map(one => one.box) ?? mapAt(view)?.boxes ?? []).map(box => box.id)

const edge = (width: number, left: string, right: string, line: string, word: string, ports: readonly number[]) => {
  const row = Array.from({ length: width - 2 }, (_, i) => (ports.includes(i + 1) ? '┬' : line))
  const title = word === '' ? '' : `${line} ${word} `

  return left + title + row.slice(cells(title)).join('') + right
}

/** A box, border and all. */
export const boxRows = (one: Placed, words: { top: string; bottom: string }, isLoose: boolean, ports: readonly number[]) => {
  const [line, side] = isLoose ? ['╌', '╎'] : ['─', '│']
  const inner = one.width - 4

  return [
    edge(one.width, '┌', '┐', line, words.top, []),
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

/** What was said at the step on screen. */
const boardLine = (board: Board): string => {
  const at = stepOf(board)

  return at < 0 ? '' : `Step ${at + 1} of ${board.steps.length}: ${board.steps[at]!.words}`
}

export const plainText = (view: View): string[] => {
  const map = mapAt(view)
  if (!map) return ['No map yet.']
  const name = (id: string) => map.boxes.find(b => b.id === id)?.label ?? id

  return [
    map.title,
    ...map.boxes.map(box => plainRow(map, box, view)),
    ...(view.board ? [boardLine(view.board)] : []),
    ...(view.failure ? [view.failure] : []),
    ...(map.steps ?? []).map((s, i) => `${i + 1}. ${name(s.from)} → ${name(s.to)}: ${s.label}`),
  ]
}

const colourOf = (kind: Change['kind'] | undefined, doing: Touch['kind'] | undefined) =>
  (doing !== undefined && doing !== 'done') || kind !== undefined ? BLUE : undefined

export const drawPane = (ui: Elements['terminal'], scene: Scene, acts: Acts) => {
  const { Box: Row, Text, Button, Input } = ui
  const { view, touches, columns } = scene
  const { plan, review, board } = view
  const map = mapAt(view)
  const doing = activity(view, touches)

  const stateWord =
    plan === undefined ? '' : plan.state === 'draft' ? (view.asked === undefined ? 'not approved' : 'change sent · not approved') : plan.state === 'done' ? 'done' : 'approved'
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
        <Text dimColor>{view.waiting ? `Claude is working on: ${view.waiting}` : 'No map yet. Try /map how does login work'}</Text>
        {view.trail && <Row flexDirection="row"><Button key="back" plain hotkey="b" autoFocus onPress={() => acts.back()}>back up</Button></Row>}
      </Row>
    )

  const selected = map.boxes.find(box => box.id === view.selected) ?? map.boxes[0]
  const drawn = scene.isTerminal ? layoutFor(view, columns) : undefined
  const sequence = scene.isTerminal ? layoutSteps(map, columns) : undefined
  const ready = (id: string) => (view.mode === undefined && selected?.id === id ? ({ autoFocus: true } as const) : {})

  /** The step a box came with, from 0. The one on screen is blue. */
  const stepWith = (id: string) => (board ? cameWith(board, map.boxes.findIndex(box => box.id === id)) : -1)
  const card = (one: Placed, lines: readonly string[]) => {
    const change = changeOf(view, one.box.id)
    const step = stepWith(one.box.id)
    const now = doing.get(one.box.id)
    const stale = view.stale?.[one.box.id]
    const ran = view.run?.boxes[one.box.id]
    const last = [...(lines[one.y + one.rows.length + 1] ?? '')]
    const ports = last.flatMap((c, x) => (c !== ' ' && x > one.x && x < one.x + one.width - 1 ? [x - one.x] : []))
    const rows = boxRows(one, { top: step >= 0 ? `step ${step + 1}` : wordFor(view, change), bottom: now ?? stale ?? ranWord(ran) }, isGuess(view, one.box), ports)

    return (
      <Row position="absolute" top={one.y} left={one.x - 1} width={one.width + 1} height={rows.length}>
        <Button key={boxKey(one.box.id)} plain label={one.box.label} {...ready(one.box.id)} onPress={() => acts.select(one.box.id)}>
          <Row flexDirection="column">
            {rows.map(row => (
              <Text color={colourOf(change?.kind, now) ?? (stale ? ORANGE : (board && step === stepOf(board)) || ran?.isRun ? BLUE : undefined)} dimColor={ran?.isRun === false} bold={selected?.id === one.box.id} wrap="truncate-end">
                {row}
              </Text>
            ))}
          </Row>
        </Button>
      </Row>
    )
  }
  const canvas = (size: Layout | Sequence) => (
    <Row position="relative" width={size.width} height={size.height}>
      <Row position="absolute" top={0} left={0} width={size.width} flexDirection="column">
        {size.lines.map(line => (
          <Text wrap="truncate-end">{line === '' ? ' ' : line}</Text>
        ))}
      </Row>
      {size.boxes.map(one => card(one, size.lines))}
    </Row>
  )
  const list = () => (
    <Row flexDirection="column">
      {map.boxes.map(box => {
        const now = doing.get(box.id)

        return (
          <Button key={boxKey(box.id)} plain {...ready(box.id)} onPress={() => acts.select(box.id)}>
            {cut(plainRow(map, box, view), Math.max(8, columns - 10)) + (now ? ` ${now}` : view.stale?.[box.id] ? ` ${view.stale[box.id]}` : view.run?.boxes[box.id] ? ` ${ranWord(view.run.boxes[box.id])}` : '')}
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

  return (
    <Row flexDirection="column">
      {header}
      <Row overflowY="scroll" paddingRight={drawn || sequence ? 0 : 1}>
        {sequence ? canvas(sequence) : drawn ? canvas(drawn) : list()}
      </Row>
      {board && board.steps.length > 0 && <Text>{boardLine(board)}</Text>}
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
      {selected && (
        <Text>
          <Text bold>{selected.label}</Text>
          {` > ${detail(map, selected, change, view)}`}
        </Text>
      )}
      {selected && view.stale?.[selected.id] && (
        <Text color={ORANGE}>
          {view.stale[selected.id] === 'gone' ? 'Its place in the code is gone.' : 'Its code changed since this map was drawn.'}
        </Text>
      )}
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
          <Button key="edit" plain hotkey="e" onPress={() => acts.startSaying()}>change</Button>
          <Button key="why" plain hotkey="w" onPress={() => acts.why()}>why</Button>
          <Button key="open" plain hotkey="o" onPress={() => acts.open()}>open</Button>
          {board && stepOf(board) < board.steps.length - 1 && <Button key="next" plain hotkey="n" onPress={() => acts.walk(1)}>next step</Button>}
          {board && stepOf(board) > 0 && <Button key="previous" plain hotkey="p" onPress={() => acts.walk(-1)}>previous step</Button>}
          {!plan && !review && <Button key="zoom" plain hotkey="z" onPress={() => acts.zoom()}>go inside</Button>}
          {view.trail && <Button key="back" plain hotkey="b" onPress={() => acts.back()}>back up</Button>}
          {view.stale && <Button key="refresh" plain hotkey="r" onPress={() => acts.refresh()}>update the map</Button>}
          {review && !review.pull && <Button key="copy" plain hotkey="c" onPress={() => acts.copy()}>copy as text</Button>}
          {review && !review.pull && <Button key="post" plain hotkey="p" onPress={() => acts.post()}>put in pull request</Button>}
          {plan?.state === 'draft' && (
            <Button key="approve" plain hotkey="a" onPress={() => acts.approve()}>approve</Button>
          )}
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
  Math.max(0, ...(view.board?.steps ?? []).map((_, at) => wrapped(boardLine({ ...view.board!, at }), columns).length)) +
  Math.max(
    2,
    ...(view.map?.boxes ?? []).map(box => {
      const change = changeOf(view, box.id)

      return (
        wrapped(`${box.label} > ${detail(view.map!, box, change, view)}`, columns).length +
        (change ? wrapped(change.files.join(', '), columns).length : 0)
      )
    }),
  )

/** What the pane says about the selected box: why it changes, else what it leads to. */
export const detail = (map: WayMap, box: Box, change: Change | undefined, marks: Marks): string => {
  if (change) return change.why
  const name = (id: string) => map.boxes.find(b => b.id === id)?.label ?? id
  const out = map.arrows.flatMap((arrow, i) => {
    if (arrow.from !== box.id) return []
    const isTaken = marks.run?.arrows[i] ?? undefined

    return [`${arrow.label ? `${arrow.label} ` : ''}→ ${name(arrow.to)}${isTaken === undefined ? '' : isTaken ? ' (taken)' : ' (not taken)'}`]
  })
  if (isGuess(marks, box)) return 'a guess: Wayfence could not find this in the code'

  return out.join(', ') || (box.ref?.path ?? box.files[0] ?? 'nothing more is known')
}
