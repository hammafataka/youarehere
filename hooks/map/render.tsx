import type { Elements } from 'claude-code'

import type { Box, Change, Plan, Step, Touch, View, WayMap } from '../../types'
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

export const changeOf = (plan: Plan | undefined, id: string): Change | undefined =>
  plan?.changes.find(change => change.box === id)

/** Everything a box stands for: its own files and those its change lists. */
export const filesOf = (box: Box, plan: Plan | undefined): string[] => [
  ...new Set([...box.files, ...(changeOf(plan, box.id)?.files ?? [])]),
]

/** A planned new file cannot exist yet, so its box is no guess. */
export const isNewBox = (plan: Plan | undefined, box: Box) => changeOf(plan, box.id)?.kind === 'new'

export const isGuess = (plan: Plan | undefined, box: Box) => box.status === 'guess' && !isNewBox(plan, box)

const noteFor = (plan: Plan | undefined) => (box: Box) => (isGuess(plan, box) ? 'a guess' : '')

/** What Claude does in each box now; the last touch of a box wins. */
export const activity = (view: View, touches: readonly Touch[]): Map<string, Touch['kind']> => {
  const now = new Map<string, Touch['kind']>()
  for (const touch of touches)
    for (const box of view.map?.boxes ?? [])
      if (filesOf(box, view.plan).includes(touch.path)) now.set(box.id, touch.kind)

  return now
}

export const layoutFor = (view: View, columns: number): Layout | undefined =>
  view.map && !view.map.steps ? layoutMap(view.map, columns, noteFor(view.plan)) : undefined

/** The order that Tab and the arrow keys walk the boxes in. */
export const orderOf = (view: View, columns: number): string[] =>
  (layoutFor(view, columns)?.boxes.map(one => one.box) ?? view.map?.boxes ?? []).map(box => box.id)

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
export const plainRow = (map: WayMap, box: Box, plan: Plan | undefined): string => {
  const to = map.arrows.filter(a => a.from === box.id).map(a => map.boxes.find(b => b.id === a.to)?.label ?? a.to)
  const kind = changeOf(plan, box.id)?.kind

  return [
    isGuess(plan, box) ? '?' : kind === 'new' ? '+' : kind === 'change' ? '~' : '·',
    box.label,
    isGuess(plan, box) ? '(a guess)' : `(${[kind, whereOf(box, 40)].filter(Boolean).join(', ')})`,
    ...(to.length > 0 ? [`→ ${to.join(', ')}`] : []),
  ].join(' ')
}

export const plainText = (view: View): string[] => {
  if (!view.map) return ['No map yet.']
  const name = (id: string) => view.map!.boxes.find(b => b.id === id)?.label ?? id

  return [
    view.map.title,
    ...view.map.boxes.map(box => plainRow(view.map!, box, view.plan)),
    ...(view.map.steps ?? []).map((s, i) => `${i + 1}. ${name(s.from)} → ${name(s.to)}: ${s.label}`),
  ]
}

const colourOf = (kind: Change['kind'] | undefined, doing: Touch['kind'] | undefined) =>
  (doing !== undefined && doing !== 'done') || kind !== undefined ? BLUE : undefined

export const drawPane = (ui: Elements['terminal'], scene: Scene, acts: Acts) => {
  const { Box: Row, Text, Button, Input } = ui
  const { view, touches, columns } = scene
  const { map, plan } = view
  const doing = activity(view, touches)

  const stateWord =
    plan === undefined ? '' : plan.state === 'draft' ? (view.asked === undefined ? 'not approved' : 'change sent · not approved') : plan.state === 'done' ? 'done' : 'approved'
  const header = (
    <Row flexDirection="row" justifyContent="space-between" width={columns}>
      <Text bold wrap="truncate-end">
        {plan ? `plan: ${plan.name}` : map ? `map: ${map.title}` : 'Wayfence'}
      </Text>
      <Row flexDirection="row" flexShrink={0}>
        {stateWord !== '' && <Text color={plan?.state === 'draft' ? ORANGE : undefined}>{stateWord}</Text>}
        {scene.fence === undefined && plan?.state === 'approved' && <Text dimColor> · fence off</Text>}
        {scene.fence !== undefined && (
          <Text color={BLUE}>{`${stateWord === '' ? '' : ' · '}fence on${scene.fence === plan?.name ? '' : ` (${scene.fence})`}`}</Text>
        )}
      </Row>
    </Row>
  )
  if (!map)
    return (
      <Row flexDirection="column">
        {header}
        <Text dimColor>{view.waiting ? `Claude is working on: ${view.waiting}` : 'No map yet. Try /map how does login work'}</Text>
      </Row>
    )

  const selected = map.boxes.find(box => box.id === view.selected) ?? map.boxes[0]
  const drawn = scene.isTerminal ? layoutFor(view, columns) : undefined
  const sequence = scene.isTerminal ? layoutSteps(map, columns) : undefined
  const ready = (id: string) => (view.mode === undefined && selected?.id === id ? ({ autoFocus: true } as const) : {})

  const card = (one: Placed, lines: readonly string[]) => {
    const kind = changeOf(plan, one.box.id)?.kind
    const now = doing.get(one.box.id)
    const last = [...(lines[one.y + one.rows.length + 1] ?? '')]
    const ports = last.flatMap((c, x) => (c !== ' ' && x > one.x && x < one.x + one.width - 1 ? [x - one.x] : []))
    const rows = boxRows(one, { top: kind ?? '', bottom: now ?? '' }, isGuess(plan, one.box), ports)

    return (
      <Row position="absolute" top={one.y} left={one.x - 1} width={one.width + 1} height={rows.length}>
        <Button key={boxKey(one.box.id)} plain label={one.box.label} {...ready(one.box.id)} onPress={() => acts.select(one.box.id)}>
          <Row flexDirection="column">
            {rows.map(row => (
              <Text color={colourOf(kind, now)} bold={selected?.id === one.box.id} wrap="truncate-end">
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
            {cut(plainRow(map, box, plan), Math.max(8, columns - 10)) + (now ? ` ${now}` : '')}
          </Button>
        )
      })}
      {(map.steps ?? []).map((step, i) => (
        <Text>{stepLine(map, step, i)}</Text>
      ))}
    </Row>
  )

  const known = new Set(map.boxes.flatMap(box => filesOf(box, plan)))
  const stray = touches.filter(touch => !known.has(touch.path)).at(-1)
  const change = selected && changeOf(plan, selected.id)

  return (
    <Row flexDirection="column">
      {header}
      <Row overflowY="scroll" paddingRight={drawn || sequence ? 0 : 1}>
        {sequence ? canvas(sequence) : drawn ? canvas(drawn) : list()}
      </Row>
      {stray && <Text dimColor>{`Also ${stray.kind === 'done' ? 'touched' : stray.kind}: ${stray.path}`}</Text>}
      {scene.open.length > 0 && (
        <Text color={ORANGE}>{`Outside the plan, not accepted: ${scene.open.join(', ')}`}</Text>
      )}
      {selected && (
        <Text>
          <Text bold>{selected.label}</Text>
          {` > ${detail(map, selected, change, plan)}`}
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
export const footerRows = ({ map, plan }: View, columns: number): number =>
  Math.max(
    2,
    ...(map?.boxes ?? []).map(box => {
      const change = changeOf(plan, box.id)

      return (
        wrapped(`${box.label} > ${detail(map!, box, change, plan)}`, columns).length +
        (change ? wrapped(change.files.join(', '), columns).length : 0)
      )
    }),
  )

/** What the pane says about the selected box: why it changes, else what it leads to. */
export const detail = (map: WayMap, box: Box, change: Change | undefined, plan: Plan | undefined): string => {
  if (change) return change.why
  const name = (id: string) => map.boxes.find(b => b.id === id)?.label ?? id
  const out = map.arrows
    .filter(arrow => arrow.from === box.id)
    .map(arrow => (arrow.label ? `${arrow.label} → ${name(arrow.to)}` : `→ ${name(arrow.to)}`))
  if (isGuess(plan, box)) return 'a guess: Wayfence could not find this in the code'

  return out.join(', ') || (box.ref?.path ?? box.files[0] ?? 'nothing more is known')
}
