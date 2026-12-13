import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register, Timer, ToolCallResult } from 'claude-code'

import type { Board, Box, FenceRecord, FileChange, Inner, Plan, Review, Stale, Touch, View, WayMap } from '../types'
import { dropBlock, rulesFor, runBlocked, SHELLS } from './fence/block'
import {
  ask, FILE_TOOLS, guardFile, guardShell, guardTurn, hasGit, isCaseBlind, list, LOOKING, placeOf, resetGuard, targetOf, withNote, type Notes,
} from './fence/guard'
import { isInPlan, planFiles } from './fence/paths'
import { checkMap, inOldOrder, parseMap, refPaths, summary, type RawMap } from './map/check'
import { openingFor } from './map/editor'
import { keepView, keptView } from './map/keep'
import { atRest, namedIn, withTouch } from './map/touch'
import { boxKey, drawPane, filesOf, footerRows, hasInside, idOfKey, isNewBox, layoutFor, orderOf, plainText, runLine, type Acts } from './map/render'
import { boxesOf, chosen, goTo, MOST_WORDS, stepOf, strolled, walked, withStep } from './map/board'
import { asDrawn, listText, partOf, placeIn, readPlace, savedMaps, savedPaths, saveMap, staleBoxes, staleWords, topMaps } from './map/saved'
import { layoutSteps } from './map/sequence'
import { approved, inRepo, parsePlan, recordOf, type RawPlan } from './plan/approve'
import { cut } from './map/width'
import { git, readRecord, updateRecord } from './plan/store'
import { parseReview, type RawReview } from './review/changes'
import { readMap } from './review/import'
import { branchOf, describe, fileAt, pullRequest, type Branch } from './review/host'
import { MOST_TEXT, putIn, reviewText } from './review/text'
import { KNOWN, recording, type Recording } from './run/command'
import { fromGo, fromIstanbul, fromPython, fromV8, together, type Cover } from './run/cover'
import { marksOf } from './run/marks'
import { binsOf, commandFor, fetched, namesOf, testsIn, tools } from './run/suggest'
import { DRAW_MAP, PROPOSE_PLAN } from './schema'

const PANE = 'wayfence'
/** The widest pane worth asking for. The terminal gives at most 45% anyway. */
const WIDE = 100
/** While Claude still reads, the width is a guess that suits most maps. */
const EMPTY = 80
const OWN: readonly string[] = ['mcp__wayfence__draw_map', 'mcp__wayfence__propose_plan']

const viewAtom = atom({ plugin: 'wayfence', key: 'view' } as const, {}, { shape: 'view-1' })
const draftAtom = atom({ plugin: 'wayfence', key: 'draft' } as const, null, { shape: 'draft-1' })
const touchesAtom = atom({ plugin: 'wayfence', key: 'touches' } as const, [], { shape: 'touches-1' })
const openAtom = atom({ plugin: 'wayfence', key: 'open' } as const, [], { shape: 'open-1' })
const insidesAtom = atom({ plugin: 'wayfence', key: 'insides' } as const, [], { shape: 'insides-1' })
const innerAtom = atom({ plugin: 'wayfence', key: 'inner' } as const, null, { shape: 'inner-1' })
const rootAtom = atom({ plugin: 'wayfence', key: 'root' } as const, '', { shape: 'root-1' })

/** The session's project folder, kept while Claude moves to a worktree. */
let startRoot = ''
/** What the last drawing showed: the arrow keys answer from it at once. */
let shown: { view: View; order: string[]; selected?: string; isSaying: boolean } = { view: {}, order: [], isSaying: false }
/** Whether the pane is open: closing it by hand is remembered with the picture. */
let isPaneOpen = false

async function toRoot($: EngineInterface, cwd: string): Promise<string> {
  const top = await git($, cwd, ['rev-parse', '--show-toplevel']).catch(() => undefined)
  const path = top?.exitCode === 0 ? top.stdout.trim() : cwd

  return (await $.fs.stat(path, { resolve: true })).realPath?.replace(/\\/g, '/') ?? path
}

async function rootOf($: EngineInterface): Promise<string> {
  if (startRoot !== '') return startRoot
  const kept = await read($, rootAtom)
  startRoot = kept !== '' ? kept : await toRoot($, await $.session.root())
  if (kept === '') await update($, rootAtom, () => startRoot)

  return startRoot
}

/** The status line: which plan the fence follows, or nothing while it is off. */
async function showFence($: EngineInterface): Promise<void> {
  try {
    const record = await readRecord($, await rootOf($))
    if (!record?.isOn) return $.ui.status(undefined)
    const count = planFiles(record.plan).length
    $.ui.status(`fence on: ${record.plan.name}, ${count} ${count === 1 ? 'file' : 'files'}`)
  } catch (error) {
    // Only the picture: the guard reads for itself, and refuses when it cannot.
    $.ui.log(`the fence could not be shown: ${String(error)}`, { to: 'debug' })
  }
}

function notesFor($: EngineInterface): Notes {
  return {
  changed: async record => {
    await showFence($)
    await update($, viewAtom, view => (view.plan?.state === 'draft' ? view : { ...view, plan: record.plan, map: record.plan.map }))
    await update($, openAtom, open => open.filter(path => !isInPlan(record.plan, path, true)))
  },
  unsettled: async paths => void (await update($, openAtom, open => [...new Set([...open, ...paths])])),
  settled: async paths => void (await update($, openAtom, open => open.filter(path => !paths.includes(path)))),
  wrote: async paths => drawTouches($, list => withTouch(list, paths, 'done')),
  }
}

/** The live map is a picture: it must never stand in an edit's way. */
async function drawTouches($: EngineInterface, change: (list: Touch[]) => Touch[]): Promise<void> {
  try {
    if ((await read($, viewAtom)).map !== undefined) await update($, touchesAtom, list => change(list).slice(-200))
  } catch (error) {
    $.ui.log(`the live map missed a file: ${String(error)}`, { to: 'debug' })
  }
}

async function touch($: EngineInterface, given: string, kind: Touch['kind']): Promise<void> {
  const rel = await placeOf($, await rootOf($), given).then(place => place?.rel, () => undefined)
  if (rel !== undefined) await drawTouches($, list => withTouch(list, [rel], kind))
}

/** A command says what it touches only in its own words. */
async function touchNamed($: EngineInterface, command: unknown, isReadOnly: boolean): Promise<void> {
  if (typeof command !== 'string') return
  const view = await read($, viewAtom)
  const named = namedIn(command, [...new Set((view.map?.boxes ?? []).flatMap(box => filesOf(box, view)))])
  if (named.length > 0) await drawTouches($, list => withTouch(list, named, isReadOnly ? 'reading' : 'in use'))
}

let keeping: Timer | undefined

/** For keys that are pressed many times in a row: one note when they rest. */
function keepSoon($: EngineInterface): void {
  keeping?.cancel()
  keeping = $.clock.after(1000, () => keep($))
}

/** Notes the picture in the conversation, which is all that the next process of this session gets. */
async function keep($: EngineInterface): Promise<void> {
  await keepView($, await read($, viewAtom), isPaneOpen, await read($, openAtom), await read($, touchesAtom))
}

/** Puts back what an earlier process of this session showed. `false` where there is nothing to put back. */
async function restore($: EngineInterface, record: FenceRecord | undefined): Promise<boolean> {
  const kept = await keptView($)
  const now = await read($, viewAtom)
  isPaneOpen = kept?.isOpen ?? false
  // After a reload the state is still there, and newer than the note.
  if (!kept?.view || now.map || now.waiting !== undefined) return false
  let { view } = kept
  if (view.plan && view.plan.state !== 'draft') {
    // What was approved is read from Wayfence's own copy. The note only says which plan it was.
    if (record?.plan.approvedAt === undefined || record.plan.approvedAt !== view.plan.approvedAt) return false
    view = { ...view, plan: record.plan, map: record.plan.map }
  }
  await update($, viewAtom, () => view)
  if (view.plan?.state === 'draft') await update($, draftAtom, () => view)
  await update($, touchesAtom, () => kept.touches)
  if (record?.isOn) await update($, openAtom, () => kept.open)
  if (kept.isOpen) await openPane($, await lookAgain($), false)

  return true
}

async function openPane($: EngineInterface, view: View, isAsked: boolean): Promise<boolean> {
  const drawn = layoutFor(view, WIDE) ?? (view.map ? layoutSteps(view.map, WIDE) : undefined)
  const columns = Math.max(48, drawn ? drawn.width + 2 : EMPTY)
  const { isPlaced } = await $.ui.open({
    id: PANE,
    title: 'Wayfence',
    rows: Math.min(60, (drawn?.height ?? view.map?.boxes.length ?? 1) + 6 + footerRows(view, columns - 2)),
    columns,
    ...(isAsked ? { focus: true as const } : {}),
  })
  isPaneOpen = true
  await keep($)

  return isPlaced
}

/** The text of each file. `gone` are read as they stood in a commit, the others on disk or in the commit `at`. */
async function sourcesOf(
  $: EngineInterface, root: string, paths: readonly string[], before?: { commit: string; gone: readonly string[] }, at?: string,
): Promise<Map<string, string>> {
  const sources = new Map<string, string>()
  await Promise.all(
    paths.map(async path => {
      try {
        const commit = before?.gone.includes(path) ? before.commit : at
        if (commit !== undefined) {
          const text = await fileAt($, root, commit, path)
          if (text !== undefined) sources.set(path, text)

          return
        }
        const place = await placeOf($, root, `${root}/${path}`)
        if (place?.rel === undefined) return
        const { size, kind } = await $.fs.stat(place.path)
        if (kind === 'file') sources.set(path, await $.fs.read(place.path, size > 4_000_000 ? { length: 4_000_000 } : {}))
      } catch {
        // No such file: its boxes stay guesses.
      }
    }),
  )

  return sources
}

/** Reads the files the refs name and marks each box checked or a guess. */
async function checked(
  $: EngineInterface, root: string, map: WayMap, before?: { commit: string; gone: readonly string[] }, at?: string,
): Promise<WayMap> {
  return checkMap(map, await sourcesOf($, root, refPaths(map), before, at))
}

/** Looks at the code again for the map on screen, and marks the boxes it has left behind. Never in the way of the work. */
async function lookAgain($: EngineInterface): Promise<View> {
  const view = await read($, viewAtom)
  try {
    if (!view.map || view.plan || view.review) return view
    const root = await rootOf($)
    const kept = (await savedMaps($, root)).find(one => one.id === view.map?.id)
    if (!kept) return view
    const { map, stale } = staleBoxes(kept.map, await sourcesOf($, root, savedPaths(kept.map)), kept.prints)
    const next = Object.keys(stale).length > 0 ? stale : undefined
    if (JSON.stringify([map, next]) === JSON.stringify([view.map, view.stale])) return view

    return await update($, viewAtom, ({ stale: _, ...now }) => (now.map?.id === map.id && !now.plan ? { ...now, map, ...(next ? { stale: next } : {}) } : now))
  } catch (error) {
    $.ui.log(`the map could not be checked again: ${String(error)}`, { to: 'debug' })

    return view
  }
}

/** Ten minutes, the longest a mod may wait for a program. */
const LONGEST_RUN = 600_000

const parsed = (text: string): unknown => {
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}
const at = (value: unknown, key: string): unknown => (typeof value === 'object' && value !== null ? (value as Record<string, unknown>)[key] : undefined)

/** A Go file as Go itself names it: the module of the nearest go.mod, and the path below that. */
async function goNameOf($: EngineInterface, root: string, path: string): Promise<string | undefined> {
  const parts = path.split('/')
  for (let i = parts.length - 1; i >= 0; i--) {
    const text = await $.fs.read([root, ...parts.slice(0, i), 'go.mod'].join('/')).catch(() => undefined)
    const name = text === undefined ? undefined : /^\s*module\s+"?([^\s"]+)/m.exec(text)?.[1]
    if (name !== undefined) return [name, ...parts.slice(i)].join('/')
  }

  return undefined
}

/** Reads the report a run left in `out`, for the files of the map alone. */
async function coversIn($: EngineInterface, root: string, { runner }: Recording, out: string, sources: ReadonlyMap<string, string>): Promise<Map<string, Cover>> {
  const covers = new Map<string, Cover>()
  const real = (await $.fs.stat(root)).realPath
  const absolute = (path: string) => [`${root}/${path}`, `${real}/${path}`]
  const text = async (name: string) => $.fs.read(`${out}/${name}`).catch(() => '')
  if (runner === 'node') {
    const reports = (await $.fs.list(out)).filter(one => one.name.endsWith('.json'))
    const read = await Promise.all(reports.map(async one => parsed(await text(one.name))))
    for (const [path, source] of sources) {
      const urls = absolute(path).map(one => `file://${encodeURI(one)}`)
      const found = read.flatMap(report => {
        const compiled = at(report, 'source-map-cache')
        const scripts = at(report, 'result')

        return (Array.isArray(scripts) ? scripts : []).flatMap(script => {
          const url = String(at(script, 'url'))

          return urls.includes(url) && at(compiled, url) === undefined ? (fromV8(at(script, 'functions'), source, url) ?? []) : []
        })
      })
      if (found.length > 0) covers.set(path, together(found))
    }

    return covers
  }
  const report = runner === 'go' ? await text('go.out') : parsed(await text(runner === 'pytest' ? 'python.json' : 'coverage-final.json'))
  for (const [path, source] of sources) {
    const files = runner === 'pytest' ? at(report, 'files') : report
    const one = [path, ...absolute(path)].map(name => at(files, name)).find(found => found !== undefined)
    const name = runner === 'go' ? await goNameOf($, root, path) : undefined
    const cover = runner === 'go' ? (name === undefined ? undefined : fromGo(String(report), name, source)) : runner === 'pytest' ? fromPython(one, source) : fromIstanbul(one, source)
    if (cover) covers.set(path, cover)
  }

  return covers
}

/** Whether the project has a test tool, so that `npx` starts it and does not download it. */
async function hasTool($: EngineInterface, root: string, tool: string): Promise<boolean> {
  for (const path of binsOf(root, tool)) if (await $.fs.exists(path).catch(() => false)) return true

  return false
}

async function scriptsOf($: EngineInterface, root: string): Promise<Record<string, string>> {
  return (at(parsed(await $.fs.read(`${root}/package.json`).catch(() => '')), 'scripts') ?? {}) as Record<string, string>
}

/** Test commands of this project that fit the map: the tests that name its files, run as the project runs them. */
async function testsFor($: EngineInterface, map: WayMap): Promise<string> {
  const root = await rootOf($)
  const names = namesOf(savedPaths(map))
  if (names.length === 0) return ''
  const found = await git($, root, ['grep', '-F', '-I', '-o', ...names.flatMap(name => ['-e', name])]).catch(() => undefined)
  if (found?.exitCode !== 0) return ''
  const scripts = await scriptsOf($, root)
  const has: string[] = []
  for (const tool of tools) if (await hasTool($, root, tool)) has.push(tool)
  const commands = [...new Set(testsIn(found.stdout).map(test => commandFor(test, scripts, has)))].filter(one => one !== undefined).slice(0, 3)

  return commands.length === 0 ? '' : `\nThese tests name code on this map:\n${commands.map(one => `  /map run ${one}`).join('\n')}`
}

/** What a failed command said last, without the lines that never say why. */
const lastWords = (text: string): string =>
  cut(text.replace(/\x1b\[[\d;]*m/g, '').split('\n').map(line => line.trim()).filter(line => line !== '' && !/^(Snapshots|Time|Duration|Start at)\b/.test(line)).slice(-3).join(' '), 300)

/** Runs the person's test command once and shows on the open map which code it went through. */
async function record($: EngineInterface, command: string): Promise<string> {
  // The code may have moved since the map was drawn.
  const { map, plan, review, running } = await lookAgain($)
  if (!map) return 'Open a map first: the run is shown on it. /map brings back the last one, and /map <question> asks for one.'
  if (plan || review) return `What is open is ${plan ? 'a plan' : 'the map of a branch'}, and a run is shown on a map of the code. /map open 1 opens the last one, and /map <question> asks for one.`
  if (map.steps) return 'A sequence diagram has no boxes in the code to show it on. Ask for a map.'
  if (running) return `Still running: ${running}`
  const root = await rootOf($)
  if (command === '') return `Which test command?${(await testsFor($, map)) || ` Wayfence can record ${KNOWN}, for example /map run npx jest <test file>`}`
  const tool = fetched(command)
  if (tool !== undefined && !(await hasTool($, root, tool)))
    return `Nothing was run: ${tool} is not installed in this project, so npx would download it.${await testsFor($, map)}`
  const sources = await sourcesOf($, root, savedPaths(map))
  const made = await $.process.run(['mktemp', '-d'])
  const out = made.stdout.trim()
  if (made.exitCode !== 0 || !out.startsWith('/')) return 'Nothing was run: there is no temporary folder to keep the report in.'
  const job = recording(command, await scriptsOf($, root), out, [...sources.keys()])
  const clean = () => $.process.run(['rm', '-rf', out]).catch(() => undefined)
  if ('error' in job) {
    await clean()

    return job.error
  }
  await openPane($, await update($, viewAtom, ({ run: _, failure: _f, ...view }) => ({ ...view, running: command })), false)
  const finish = async () => {
    let words = ''
    const fail = async (why: string) => {
      words = why
      const view = await update($, viewAtom, ({ running: _, ...now }) => (now.map?.id === map.id && !now.plan ? { ...now, failure: why } : now))
      if (view.failure === why) await openPane($, view, false)
    }
    try {
      const { exitCode, stdout, stderr } = await $.process.run(['/bin/sh', '-c', job.command], { cwd: root, env: job.env, timeoutMs: LONGEST_RUN })
      const covers = await coversIn($, root, job, out, sources)
      const marks = marksOf(map, sources, covers, job.runner !== 'pytest')
      const said = lastWords(`${stdout}\n${stderr}`)
      if (covers.size === 0) {
        await fail(`Nothing was recorded: the run left no report on the files of this map. ${exitCode === 0 ? '' : `It failed with exit ${exitCode}. `}${said}`)
      } else if (exitCode !== 0 && !Object.values(marks.boxes).some(one => one.isRun)) {
        // A tool that finds or loads no test reports every line as not run, which says nothing about the code.
        await fail(`Nothing is marked: "${command}" failed with exit ${exitCode} and ran no code of this map. It said: ${said}`)
      } else {
        const view = await update($, viewAtom, ({ running: _, ...now }) => (now.map?.id === map.id && !now.plan ? { ...now, run: { command, exit: exitCode, ...marks } } : now))
        await openPane($, view, false)
        words = view.run ? runLine(map, view.run) : `The run is over, but the map it was for is no longer open.`
      }
    } catch (error) {
      await fail(`Nothing was recorded: ${cut(String(error), 300)}`)
    }
    await update($, viewAtom, ({ running: _, ...now }) => now)
    await clean()
    $.ui.toast(words)
  }
  void finish()

  $.ui.log(`recording: ${job.command}`, { to: 'debug' })
  const added = job.command === command ? '' : ` Wayfence adds the coverage flags of ${job.runner}.`

  return `Running: ${command}\nThe map shows which code it went through when it is done.${added} The report goes to a temporary folder, not into the repo.`
}

/** Opens a saved map, marked against the code of today. */
async function openSaved($: EngineInterface, number: number): Promise<string> {
  const maps = topMaps(await savedMaps($, await rootOf($)))
  const kept = maps[number - 1]
  if (!kept) return maps.length === 0 ? listText([], 0) : `There is no map ${number}. /map list names them.`
  await update($, viewAtom, () => ({ map: kept.map, ...(kept.board ? { board: kept.board } : {}) }))
  await update($, touchesAtom, () => [])
  const view = await lookAgain($)
  await openPane($, view, true)
  const words = staleWords(view.stale)

  return `Map: ${kept.map.title}${words === '' ? '' : `. ${words.replace(/^1 box/, '1 box is').replace(/boxes/, 'boxes are')}, press r to update it.`}`
}

const labelOf = (maps: readonly WayMap[], place: { map: string; box: string }) =>
  maps.find(map => map.id === place.map)?.boxes.find(box => box.id === place.box)?.label ?? place.box

const failed = (errors: string[]): ToolCallResult => ({
  deny: `Not drawn. Fix these and call again: ${errors.join('; ')}`,
})

async function drawMap($: EngineInterface, raw: RawMap & RawReview & { inside?: unknown; say?: unknown }, isOurs = false): Promise<ToolCallResult> {
  if (typeof raw.say === 'string' && raw.say.trim() !== '') return drawStep($, raw, raw.say.trim())
  if (Array.isArray(raw.changes) && raw.changes.length > 0) return drawReview($, raw)
  const root = await rootOf($)
  const before = await read($, viewAtom)
  const old = before.map
  const now = await $.clock.now()
  const parsed = parseMap(raw, `map-${now}`)
  if ('errors' in parsed) return failed(parsed.errors)
  const trail = before.plan || before.review ? undefined : before.trail
  const last = trail?.at(-1)
  const place = readPlace(raw.inside, [...(trail ?? []).map(step => step.map), ...(old ? [old] : []), ...(await savedMaps($, root)).map(one => one.map)])
  // Wayfence's own agent draws insides alone. Anything else would take the place of what the person looks at.
  if (isOurs && !place) return failed(['inside has to be one of the places you were given, exactly'])
  const isHere = place !== undefined && last !== undefined && place.map === last.map.id && place.box === last.box
  const drafted = inOldOrder(inRepo(parsed.map, root), old)
  // Drawn again after a change, it takes the place of its older self.
  const isSame =
    old !== undefined && !before.plan && !before.review && (place === undefined || isHere) &&
    drafted.boxes.some(box => old.boxes.some(one => one.id === box.id))
  const parent = place ?? (isSame && last ? { map: last.map.id, box: last.box } : undefined)
  const named: WayMap = isSame ? { ...drafted, id: old.id } : drafted
  const sources = await sourcesOf($, root, savedPaths(named))
  const { map, prints } = staleBoxes(checkMap(named, sources), sources, {})
  const isSaved = await saveMap($, { id: map.id, root, at: now, map, prints, ...(parent ? { parent } : {}) })
  await noteInsides($)
  if (isOurs && !isSaved) return failed(['it could not be saved, so send this one again'])
  // Somebody may have gone in or back up while this was checked.
  const trailNow = place ? (await read($, viewAtom)).trail : trail
  const isIn = place === undefined || (trailNow?.at(-1)?.map.id === place.map && trailNow.at(-1)!.box === place.box)
  if (isOurs && !isIn) return { result: `${summary(map)}. Go on with the next one.` }
  if (place && !isIn) {
    $.ui.toast(`The inside of ${labelOf([...(old ? [old] : []), ...(await savedMaps($, root)).map(one => one.map)], place)} is ready: press z on it.`)

    return { result: `${summary(map)}. The person has gone back up, and opens it from there.` }
  }
  const view = await update($, viewAtom, () => ({ map, ...(parent && trailNow ? { trail: trailNow } : {}) }))
  await update($, touchesAtom, () => [])
  const isPlaced = await openPane($, view, false)
  if (!isPlaced) $.ui.toast('The map is ready. Type /map to see it.')

  return { result: `${summary(map)}. The person sees it${isPlaced ? '' : ' with /map'}.` }
}

/** Brings the step the person looks at into view: all of it where it fits, else its first box. The keyboard goes there if the map has it. */
async function reveal($: EngineInterface, view: View): Promise<void> {
  const { map, board } = view
  if (!map || !board) return
  const id = chosen(view)?.id
  try {
    if (id !== undefined) await $.ui.focus({ requestId: PANE, key: boxKey(id) })
    for (const id of new Set([boxesOf(map, board, stepOf(board)).at(-1), chosen(view)?.id])) if (id !== undefined) await $.ui.scroll({ in: PANE, to: { key: boxKey(id) } })
  } catch (error) {
    $.ui.log(`the map did not scroll: ${String(error)}`, { to: 'debug' })
  }
}

/** Notes which boxes have an inside, for the marks on the map. */
async function noteInsides($: EngineInterface): Promise<string[]> {
  const now = (await savedMaps($, await rootOf($))).flatMap(one => (one.parent ? [placeIn(one.parent.map, one.parent.box)] : []))

  return update($, insidesAtom, old => (JSON.stringify(old) === JSON.stringify(now) ? old : now))
}

/** One step on the whiteboard: what it adds goes on top of the steps before it. */
async function drawStep($: EngineInterface, raw: RawMap, say: string): Promise<ToolCallResult> {
  const root = await rootOf($)
  const before = await read($, viewAtom)
  const old = before.board && before.board.steps.length > 0 ? before.map : undefined
  const now = await $.clock.now()
  const parsed = parseMap(withStep(old, raw), old?.id ?? `map-${now}`)
  if ('errors' in parsed) return failed(parsed.errors)
  const sources = await sourcesOf($, root, savedPaths(parsed.map))
  const { map, prints } = staleBoxes(checkMap(inRepo(parsed.map, root), sources), sources, {})
  const steps: Board['steps'] = [...(old ? before.board!.steps : []), { words: cut(say.replace(/\s+/g, ' '), MOST_WORDS), boxes: map.boxes.length, arrows: map.arrows.length }]
  const added = map.boxes.slice(old?.boxes.length ?? 0)
  const view = await update($, viewAtom, now => {
    // Somebody who went back to an earlier step stays there, also if that was while this one was checked.
    const at = old && now.map?.id === old.id ? now.board?.at : undefined
    const board: Board = { steps, ...(at === undefined ? {} : { at }) }
    const selected = at === undefined ? boxesOf(map, board, stepOf(board))[0] : now.selected

    return { map, board, ...(selected === undefined ? {} : { selected }) }
  })
  await saveMap($, { id: map.id, root, at: now, map, prints, board: { steps } })
  await noteInsides($)
  await update($, touchesAtom, () => [])
  const isPlaced = await openPane($, view, false)
  if (isPlaced && view.board?.at === undefined) await reveal($, view)
  if (!isPlaced && !old) $.ui.toast('The board is ready. Type /map to see it.')
  const guesses = added.filter(box => box.status === 'guess').map(box => box.label)

  return {
    result: `Step ${steps.length} is on the board${isPlaced ? '' : ', seen with /map'}.${guesses.length > 0 ? ` Shown as a guess: ${guesses.join(', ')}.` : ''} Go on with the next step, or stop when all is explained.`,
  }
}

/** A map of what this branch changes: git says which files, Claude groups them. */
async function drawReview($: EngineInterface, raw: RawMap & RawReview): Promise<ToolCallResult> {
  const root = await rootOf($)
  const old = await read($, viewAtom)
  const parsed = parseMap(raw, `map-${await $.clock.now()}`)
  if ('errors' in parsed) return failed(parsed.errors)
  const branch = await branchOf($, root)
  if ('error' in branch) return failed([branch.error])
  const drafted = inOldOrder(inRepo(parsed.map, root), old.map)
  const groups = parseReview(raw, branch.files, drafted, root)
  if ('errors' in groups) return failed(groups.errors)
  const { base, from, head, files } = branch
  const map = await checked($, root, drafted, { commit: from, gone: files.filter(file => file.kind === 'removed').map(file => file.path) })
  const planned = (await readRecord($, root).catch(() => undefined))?.plan
  const inPlan = (file: FileChange) => planned !== undefined && isInPlan(planned, file.path, true)
  const strays = planned && files.some(inPlan) ? { plan: planned.name, files: files.filter(file => !inPlan(file)).map(file => file.path) } : undefined
  const review: Review = { base, from, head, files, ...groups, ...(strays && strays.files.length > 0 ? { strays } : {}) }
  const view = await update($, viewAtom, () => ({ map, review }))
  await update($, touchesAtom, () => [])
  const isPlaced = await openPane($, view, false)
  if (!isPlaced) $.ui.toast('The map is ready. Type /map to see it.')
  const left = groups.missing.length

  return {
    result:
      `${summary(map)}. ${files.length} changed files${left === 0 ? ', all of them in a group' : `, ${left} in no group: ${groups.missing.join(', ')}. The person sees them named as not on the map; draw it again if they belong somewhere`}. ` +
      `The person sees it${isPlaced ? '' : ' with /map'}, and can copy it or put it in the pull request themselves.`,
  }
}

/** How the branch moved on since the map was drawn, in words, or nothing. */
async function behind($: EngineInterface, root: string, review: Review): Promise<string> {
  const now = await git($, root, ['rev-list', '--count', `${review.head}..HEAD`])
  const count = Number(now.stdout.trim())

  return now.exitCode !== 0
    ? 'The branch has other commits than the map shows.'
    : count > 0
      ? `The branch has ${count} newer ${count === 1 ? 'commit' : 'commits'} that the map does not show.`
      : ''
}

/** Opens the map that stands in a pull request's description. Nothing here changes a branch or fetches one. */
async function openReview($: EngineInterface, number: number): Promise<string> {
  const root = await rootOf($)
  const pull = await pullRequest($, root, number)
  if ('error' in pull) return pull.error
  const found = readMap(pull.body, `pull-${number}`, root)
  if ('error' in found) return `Pull request #${number} ${found.error}`
  const { review } = found
  const isHere = (await git($, root, ['cat-file', '-e', `${review.head}^{commit}`])).exitCode === 0
  const gone = review.files.filter(file => file.kind === 'removed').map(file => file.path)
  const map = isHere ? await checked($, root, found.map, { commit: review.from, gone }, review.head) : found.map
  const view = await update($, viewAtom, () => ({ map, review: { ...review, pull: { number, ...(isHere ? {} : { isUnread: true as const }) } } }))
  await update($, touchesAtom, () => [])
  await openPane($, view, true)

  return `Opened the map from pull request #${number}.${pull.head === review.head ? '' : ' The pull request has newer commits than this map.'}`
}

const NO_REVIEW = 'There is no map of a branch yet. /map pr draws one.'

async function copyReview($: EngineInterface): Promise<string> {
  const { map, review } = await read($, viewAtom)
  if (!map || !review) return NO_REVIEW
  if (review.pull) return `This map came from pull request #${review.pull.number}. /map pr draws one of your own branch.`
  const text = reviewText(map, review)
  const { isCopied } = await $.ui.copy({ text })
  const late = await behind($, await rootOf($), review)

  return isCopied ? `Copied: the map as Markdown, for the description of a pull request. ${late}`.trim() : text
}

async function postReview($: EngineInterface): Promise<string> {
  const { map, review } = await read($, viewAtom)
  if (!map || !review) return NO_REVIEW
  if (review.pull) return `This map came from pull request #${review.pull.number}. /map pr draws one of your own branch.`
  const root = await rootOf($)
  const pull = await pullRequest($, root)
  if ('error' in pull) return `Nothing was posted. ${pull.error} /map pr copy puts the text on the clipboard instead.`
  const first = putIn(pull.body, reviewText(map, review))
  if ('error' in first) return `Nothing was posted. ${first.error}`
  const late = await behind($, root, review)
  const yes = 'Put it in'
  const answer = await ask(
    $,
    `Put this map in the description of pull request #${pull.number}, "${cut(pull.title, 80)}" (${pull.url})? ` +
      `${first.isReplacing ? 'It takes the place of the Wayfence map there.' : 'It goes below what is there.'} All other words stay. ${late}`.trim(),
    [yes, 'Not now'],
  )
  if (answer !== yes) return 'Nothing was posted.'
  // Somebody may have edited the description while the question was open.
  const now = await pullRequest($, root, pull.number)
  if ('error' in now) return `Nothing was posted. ${now.error}`
  const around = putIn(now.body, '')
  const next = putIn(now.body, reviewText(map, review, MOST_TEXT - ('body' in around ? around.body.length : 0)))
  if ('error' in next) return `Nothing was posted. ${next.error}`
  if (next.body.length > MOST_TEXT) return 'Nothing was posted. The description would be longer than GitHub allows.'
  const { error } = await describe($, root, now, next.body)

  return error === undefined ? `The map is in the description of #${now.number}: ${now.url}` : `Nothing was posted. ${error}`
}

/** What stands on disk against what the plan says of it. */
async function fileErrors($: EngineInterface, root: string, plan: Plan): Promise<{ plan: Plan; errors: string[] }> {
  const errors: string[] = []
  const changes = []
  for (const change of plan.changes) {
    const files: string[] = []
    for (const file of change.files) {
      const place = await placeOf($, root, `${root}/${file}`)
      if (place?.rel === undefined) {
        errors.push(`"${file}" leads outside the repo`)
        continue
      }
      const kind = (await $.fs.exists(place.path)) ? (await $.fs.stat(place.path)).kind : undefined
      if (kind !== undefined && kind !== 'file') errors.push(`"${file}" is a folder, list its files`)
      if (change.kind === 'change' && kind === undefined && change.files.length === 1)
        errors.push(`"${file}" does not exist, so its kind is "new"`)
      if (change.kind === 'new' && kind === 'file') errors.push(`"${file}" exists already, so its kind is "change"`)
      files.push(place.rel)
    }
    changes.push({ ...change, files })
  }

  return { plan: { ...plan, changes }, errors }
}

async function proposePlan($: EngineInterface, raw: RawPlan): Promise<ToolCallResult> {
  const root = await rootOf($)
  const old = await read($, viewAtom)
  const parsed = parsePlan(raw, `plan-${await $.clock.now()}`, root)
  if ('errors' in parsed) return failed(parsed.errors)
  const { plan, errors } = await fileErrors($, root, parsed.plan)
  if (errors.length > 0) return failed(errors)
  // A box that will be new has nothing to look up yet, and is no guess.
  const map = await checked($, root, inOldOrder(plan.map, old.map))
  const draft: Plan = { ...plan, map }
  const view = await update($, viewAtom, () => ({ map, plan: draft }))
  await update($, draftAtom, () => view)
  held = ''
  await update($, touchesAtom, () => [])
  const isPlaced = await openPane($, view, false)
  if (!isPlaced) $.ui.toast('The plan is ready. Type /fence to see it.')
  const count = planFiles(draft).length

  return {
    result:
      `${summary(map, box => isNewBox({ plan: draft }, box))}. ${count} ${count === 1 ? 'file' : 'files'} would change. ` +
      'Not approved yet: stop here and wait. The person approves it with a in the map, or tells you what to change. ' +
      'If they say yes in the chat, start: Wayfence asks them to confirm it at your first change.',
  }
}

async function say($: EngineInterface, words: string, consent: string): Promise<void> {
  await $.prompt.submit({ text: words, asUser: true, consent })
}

/** Something Claude reads with the next prompt. The person does not have to scroll past it. */
async function tell($: EngineInterface, text: string): Promise<void> {
  try {
    const row = await $.session.append({ message: { type: 'user', content: [{ type: 'text', text }] } })
    if ('deny' in row) throw new Error(String(row.deny))
  } catch (error) {
    $.ui.log(`Claude was not told: ${String(error)}`, { to: 'debug' })
  }
}

/** The plan that waits for the person's yes, also while another map is on screen. */
async function waiting($: EngineInterface): Promise<{ plan: Plan; asked?: string } | undefined> {
  const view = await read($, viewAtom)
  const { plan, asked } = (view.plan?.state === 'draft' ? view : await read($, draftAtom)) ?? {}

  return plan && { plan, ...(asked === undefined ? {} : { asked }) }
}

/** A question takes the keyboard to the prompt. This gives it back to the map, so its keys work. */
async function backToMap($: EngineInterface): Promise<void> {
  await openPane($, await read($, viewAtom), true)
}

/** Puts the plan in force that the person said yes to. Not when Claude has offered another since: only what they saw is approved. */
async function enact($: EngineInterface, draft: Plan): Promise<Plan | undefined> {
  if (JSON.stringify((await waiting($))?.plan) !== JSON.stringify(draft)) return undefined
  const plan = approved(draft, new Date(await $.clock.now()).toISOString())
  await updateRecord($, await rootOf($), () => recordOf(plan))
  resetGuard()
  await update($, draftAtom, () => null)
  await update($, viewAtom, () => ({ map: plan.map, plan }))
  await update($, openAtom, () => [])
  await keep($)
  await showFence($)

  return plan
}

/** The person goes on without the plan that waits. An older fence is not touched. */
async function drop($: EngineInterface): Promise<void> {
  await update($, draftAtom, () => null)
  await update($, viewAtom, ({ asked: _, ...view }) => (view.plan?.state === 'draft' ? { ...view, plan: { ...view.plan, state: 'dropped' as const } } : view))
  await keep($)
}

const APPROVE = 'Approve the plan and go on'
const WAIT = 'Keep waiting'
const WITHOUT = 'Go on without the plan'

/** The plan the person chose to keep waiting for: the rest of that turn is refused without another question. */
let held = ''
let isAsking = false
/** What Claude is told when a command it had started was the one that asked, by call. */
const passedBy = new Map<string, string>()

/**
 * A plan waits, and Claude starts to work. A yes in the chat reaches Claude and not Wayfence, so without
 * this the work would go on with no fence at all.
 */
async function passDraft($: EngineInterface, doing: string): Promise<{ deny?: string; note?: string }> {
  const draft = await waiting($)
  if (!draft) return {}
  const { plan, asked } = draft
  const stop = (why: string) => ({
    deny: `Wayfence stopped this: the plan "${plan.name}" is not approved, and ${why} Change nothing until it is. They approve it with a in the map, or when Wayfence asks again after their next message.`,
  })
  if (held === plan.map.id) return stop('the person chose to keep waiting.')
  if (isAsking) return { deny: `Wayfence held this back: the person is being asked right now whether they approve the plan "${plan.name}". Try this call again in a moment.` }
  isAsking = true
  try {
    // What gets approved is on screen when the question comes.
    if ((await read($, viewAtom)).plan?.state !== 'draft') await openPane($, await update($, viewAtom, () => ({ map: plan.map, ...draft })), false)
    const files = planFiles(plan)
    const answer = await ask(
      $,
      `The plan "${plan.name}" is not approved yet, and Claude wants to ${doing}\n\n` +
        `The plan allows changes to ${files.length} ${files.length === 1 ? 'file' : 'files'}: ${list(files, 8)}.${files.length > 8 ? ' All of them are on the map.' : ''}` +
        (asked === undefined ? '' : ` You asked for a change to it ("${cut(asked, 120)}"), and this is still the version from before.`) +
        '\n\nWhat should happen?',
      [APPROVE, WAIT, WITHOUT],
    )
    // It may have been approved in the map while the question was open.
    if (!(await waiting($))) return {}
    if (answer === APPROVE) {
      const done = await enact($, plan)

      return done
        ? { note: `Wayfence: the person approved the plan "${plan.name}", and the fence is on. Go ahead with the whole task. Only these files can change: ${files.join(', ')}.` }
        : stop('it changed while they were answering, so they have to look at it first.')
    }
    if (answer === WITHOUT) {
      await drop($)

      return { note: `Wayfence: the person dropped the plan "${plan.name}". Go on without it.` }
    }
    if (answer === WAIT || answer === undefined) held = plan.map.id

    return stop(answer === WAIT ? 'the person chose to keep waiting.' : answer === undefined ? 'nobody said yes.' : `the person said: ${answer}.`)
  } finally {
    isAsking = false
  }
}

async function approve($: EngineInterface): Promise<void> {
  const { plan: draft, asked } = await read($, viewAtom)
  if (draft?.state !== 'draft') return
  if (asked !== undefined) {
    const answer = await ask(
      $,
      `You asked for a change to this plan: "${cut(asked, 120)}". Claude has not offered the plan again since, so the map still shows the version from before. What should happen?`,
      ['Wait for the new version', 'Approve the version shown'],
    )
    if (answer !== 'Approve the version shown') return backToMap($)
  }
  const plan = await enact($, draft)
  if (!plan) {
    $.ui.toast('The plan changed while you were answering. Look at it, then press a again.')

    return backToMap($)
  }
  await say(
    $,
    `I approve the plan "${plan.name}". Go ahead. Only these files can change: ${planFiles(plan).join(', ')}.`,
    `Pressed approve on the plan "${plan.name}"`,
  )
}

/** Claude reads the answer of `/fence off` too. */
const NO_YES = 'That is not a yes to anything kept out before.'

async function lift($: EngineInterface, isDone: boolean): Promise<string> {
  const root = await rootOf($)
  const old = await readRecord($, root)
  const draft = await waiting($)
  if (!old?.isOn) {
    if (!draft || isDone) return `The fence is already off.${draft ? ` The plan "${draft.plan.name}" still waits for you.` : ''}`
    await drop($)

    return `The plan "${draft.plan.name}" is dropped, and no fence is on. ${NO_YES}`
  }
  const still = draft ? ` The plan "${draft.plan.name}" still waits for you. /fence off again drops it.` : ''
  const plan: Plan = isDone ? { ...old.plan, state: 'done' } : old.plan
  await updateRecord($, root, one => ({ ...(one ?? old), ...(isDone ? recordOf(plan) : {}), isOn: false }))
  resetGuard()
  await showFence($)
  await update($, openAtom, () => [])
  await update($, viewAtom, view => (view.plan?.state === 'approved' ? { ...view, plan } : view))
  await keep($)

  return isDone
    ? `"${plan.name}" is done and the fence is off. ${NO_YES}${still}`
    : `The fence is off, so Wayfence stops no more edits. ${NO_YES} /fence on puts it back.${still}`
}

async function raise($: EngineInterface): Promise<string> {
  const root = await rootOf($)
  const old = await readRecord($, root)
  if (!old || old.plan.state !== 'approved') return 'There is no approved plan here. /fence <task> asks Claude for one.'
  const record = await updateRecord($, root, one => ({ ...(one ?? old), isOn: true }))
  resetGuard()
  await showFence($)

  return `The fence is on for "${record.plan.name}".`
}

/** What the block would do for the next command. It only tells, so a failure is an answer too. */
async function blockNow($: EngineInterface, root: string, record: FenceRecord): ReturnType<typeof rulesFor> {
  try {
    return await rulesFor($, root, record, await isCaseBlind($, root))
  } catch (error) {
    return { reason: String(error) }
  }
}

async function status($: EngineInterface, isStrict: boolean, isBlocking: boolean): Promise<string> {
  const root = await rootOf($)
  const record = await readRecord($, root)
  const plan = (await waiting($))?.plan
  const draft = plan ? `\nWaiting for you: the plan "${plan.name}" is not approved.` : ''
  if (!record?.isOn) return `The fence is off.${draft}`
  const open = await read($, openAtom)
  await showFence($)
  const isInGit = await hasGit($, root)
  const block = isBlocking && isInGit ? await blockNow($, root, record) : { reason: 'blocking is off in /config' }

  return [
    `The fence is on for "${record.plan.name}", approved ${record.plan.approvedAt ?? 'at an unknown time'}.`,
    ...planFiles(record.plan).map(path => `  ${path}`),
    ...record.extras.map(path => `  ${path} (outside the repo, allowed by you)`),
    ...(open.length > 0 ? [`Changed outside the plan and not accepted: ${open.join(', ')}`] : []),
    !isInGit
      ? 'This folder is not in git, so every command that is not read-only asks you first.'
      : 'rules' in block
        ? 'Commands are stopped before they change other files.'
        : `Commands are checked after they ran, not stopped before: ${block.reason}.`,
    ...(isStrict ? ['Strict mode is on.'] : []),
  ].join('\n') + draft
}

const INSIDE_WORDS = 'Three to eight boxes for what happens within it; what lies around it gets two at most.'

/** Wayfence's own agent. It can read and draw, and nothing else. Claude is not offered it. */
const HELPER = 'wayfence:insides'
const HELPER_WORDS =
  'You draw what is inside the boxes of a map of this code, so that a person can go into them without waiting. ' +
  'For each box you are given, read its code and call mcp__wayfence__draw_map (find it with ToolSearch if you do not have it) once, with inside exactly as it is given for that box, a title of two to four words, boxes and arrows with refs. ' +
  `${INSIDE_WORDS} Read no more than each part needs, and read what several parts need only once. ` +
  'Draw a part as soon as you have read it, and send several calls at once where you can. If a call is refused, fix it once and go on. Write nothing in between. When all are drawn, end with the word done.'

const MAP_WORDS = (question: string) =>
  `${question}\n\nAnswer with a map: read the code, then call the Wayfence tool mcp__wayfence__draw_map (find it with ToolSearch). After it, one or two sentences are enough.`

const BOARD_WORDS = (question: string) =>
  `${question}\n\nExplain this on the whiteboard, step by step. Read the code first. Then make four to eight steps: for each one say one or two sentences here, and call the Wayfence tool mcp__wayfence__draw_map (find it with ToolSearch) with say (the same in short) and with only the one or two boxes, and the arrows, that this step adds. An arrow can go to a box of an earlier step. Send one step at a time, in the order in which things happen, and end with one sentence.`

const LISTED = 400

const REVIEW_WORDS = ({ base, from, head, files }: Branch) =>
  `Map what this branch changes against ${base}, for a reviewer who has not seen it.\n\n` +
  `Read the changes (git diff ${from.slice(0, 12)} ${head.slice(0, 12)} -- <file>), then call the Wayfence tool mcp__wayfence__draw_map (find it with ToolSearch) with boxes, arrows, changes and routine. ` +
  'Use 4 to 10 boxes: a box is a part of the system, not a file. Add an unchanged box only where the changes make no sense without it. ' +
  'Put every changed file in one box or in routine. Anything that changes what the code does belongs in a box, even when it is small. After it, one or two sentences are enough.\n\n' +
  `The ${files.length} changed files, from git:\n` +
  files.slice(0, LISTED).map(({ path, was, kind, added, gone }) => `${kind}${was === undefined ? '' : ` from ${was}`} ${path} +${added} -${gone}`).join('\n') +
  (files.length > LISTED ? `\nand ${files.length - LISTED} more: git diff --name-status ${from.slice(0, 12)} ${head.slice(0, 12)}` : '')

const PLAN_WORDS = (task: string) =>
  `${task}\n\nDo not edit anything yet. Read the code, then propose a plan with the Wayfence tool mcp__wayfence__propose_plan (find it with ToolSearch), and wait until I approve it.`


const about = (view: View, root: string): string => {
  const box = chosen(view)
  if (!box) return ''
  if (view.review?.pull) return `About ${filesOf(box, view).join(', ') || 'a box with no files'}, on a map of pull request #${view.review.pull.number}`
  const files = box.files.length > 0 ? ` (${box.files.join(', ')})` : ''

  return `About the box "${box.label}"${files} on the Wayfence ${view.plan ? `plan "${view.plan.name}"` : `map "${view.map?.title}"`}`
}

async function isHelper($: EngineInterface, agentId: string | undefined): Promise<boolean> {
  if (agentId === undefined) return false
  const agents = await $.agent.list().catch(() => [])

  return agents.some(one => one.id === agentId && one.type === HELPER)
}

async function askInside($: EngineInterface, map: WayMap, box: Box): Promise<void> {
  await say(
    $,
    `Go inside the box "${box.label}"${box.files.length > 0 ? ` (${box.files.join(', ')})` : ''} of the Wayfence map "${map.title}". ` +
      `Read that code, then draw a map of this part alone with mcp__wayfence__draw_map (find it with ToolSearch), with inside "${placeIn(map.id, box.id)}". ` +
      `${INSIDE_WORDS} After it, one or two sentences are enough.`,
    'Pressed go inside on a box of the map',
  )
}

/** Draws the inside of every box that has none yet, beside the conversation. Pressed again, it stops. */
async function prepare($: EngineInterface): Promise<void> {
  const { map, plan, review } = await read($, viewAtom)
  if (!map || plan || review) return
  const running = await read($, innerAtom)
  if (running) return running.map === map.id ? endInner($, true) : $.ui.toast('The insides of another map are still being drawn.')
  const insides = await noteInsides($)
  const here = chosen(await read($, viewAtom))?.id
  // The box the person is at comes first: it is the likeliest to be opened.
  const boxes = map.boxes
    .filter(box => hasInside(box) && !insides.includes(placeIn(map.id, box.id)))
    .sort((a, b) => Number(b.id === here) - Number(a.id === here))
  if (boxes.length === 0) return $.ui.toast('Every inside is drawn already. Press z on a box.')
  await update($, innerAtom, () => ({ map: map.id, todo: boxes.map(box => box.id) }))
  const list = boxes.map(box => `- "${box.label}": ${box.ref?.line === undefined ? box.files.join(', ') : `${box.ref.path}:${box.ref.line}${box.ref.symbol ? ` ${box.ref.symbol}` : ''}`}, inside "${placeIn(map.id, box.id)}"`)
  try {
    const { deny } = await $.agent.spawn({
      subagentType: HELPER,
      description: `Insides of ${cut(map.title, 30)}`,
      prompt: `These are the boxes of the map "${map.title}":\n${list.join('\n')}`,
    })
    if (deny !== undefined) throw new Error(deny)
  } catch (error) {
    await update($, innerAtom, () => null)
    $.ui.toast(`The insides could not be drawn: ${String(error)}`)
  }
}

/** The drawing of insides is over: all are there, the agent gave up, or the person stopped it. */
async function endInner($: EngineInterface, isStopped = false): Promise<void> {
  const inner = await read($, innerAtom)
  if (!inner) return
  const count = drawnOf(inner, await noteInsides($))
  await update($, innerAtom, () => null)
  if (isStopped)
    try {
      for (const one of await $.agent.list()) if (one.type === HELPER && one.status === 'running') await $.tool.call({ tool: 'TaskStop', task_id: one.id })
    } catch (error) {
      // Its next call is refused, so it ends then.
      $.ui.log(`the agent could not be stopped at once: ${String(error)}`, { to: 'debug' })
    }
  $.ui.toast(count === 0 ? 'No inside was drawn.' : `${count} of ${inner.todo.length} insides are ready: press z on a box.`)
  // Somebody may be waiting in front of one that never came. Claude cannot be asked from inside the event that ends an agent.
  $.clock.after(1, () => askAfterAll($, inner))
}

async function askAfterAll($: EngineInterface, inner: Inner): Promise<void> {
  const { waiting, trail } = await read($, viewAtom)
  const last = trail?.at(-1)
  const box = last?.map.boxes.find(one => one.id === last.box)
  if (waiting === undefined || !last || !box || last.map.id !== inner.map || !inner.todo.includes(box.id)) return
  if (!(await openPart($, last.map, box))) await askInside($, last.map, box)
}

/** How many of the insides that were missing are drawn. The saved maps say it. */
const drawnOf = (inner: Inner, insides: readonly string[]): number => inner.todo.filter(box => insides.includes(placeIn(inner.map, box))).length

/** Shows the inside of the box the person went into, if it is drawn. */
async function openPart($: EngineInterface, map: WayMap, box: Box): Promise<boolean> {
  const part = partOf(await savedMaps($, await rootOf($)), map.id, box.id)
  if (!part) return false
  await update($, viewAtom, ({ trail }) => ({ map: part.map, ...(trail ? { trail } : {}), ...(part.board ? { board: part.board } : {}) }))
  await openPane($, await lookAgain($), true)

  return true
}

function actsFor($: EngineInterface): Acts {
  return {
  select: async id => {
    await update($, viewAtom, view => goTo(view, id))
    // A click presses a box without moving the keyboard to it, so the bar would stay behind.
    await $.ui.focus({ requestId: PANE, key: boxKey(id) })
  },
  startSaying: async () => {
    await update($, viewAtom, view => ({ ...view, mode: 'say' as const }))
    await $.ui.focus({ requestId: PANE, key: 'say' })
  },
  stopSaying: async () => {
    await update($, viewAtom, ({ mode: _, ...view }) => view)
  },
  say: async words => {
    const view = await update($, viewAtom, ({ mode: _, ...rest }) => (rest.plan?.state === 'draft' ? { ...rest, asked: words } : rest))
    if (view.plan?.state === 'draft') await update($, draftAtom, () => view)
    await keep($)
    const again = view.plan
      ? ` Then call mcp__wayfence__propose_plan again with the whole plan, name "${view.plan.name}".`
      : view.review
        ? ' Then call mcp__wayfence__draw_map again, with changes and routine, if the map changes.'
        : ' Then draw the map again if it changes.'
    await say($, `${about(view, '')}: ${words}${words.endsWith('.') ? '' : '.'}${again}`, 'Typed about a box on the map')
  },
  why: async () => {
    const view = await read($, viewAtom)
    await say($, `${about(view, '')}: why is this here? Answer in a few sentences.`, 'Pressed why on a box of the map')
  },
  open: () => openFile($),
  approve: () => approve($),
  refresh: async () => {
    const { map, stale = {} } = await read($, viewAtom)
    if (!map) return
    const named = (kind: Stale) => map.boxes.filter(box => stale[box.id] === kind).map(box => `${box.label} (${box.files.join(', ')})`)
    const [old, gone] = [named('outdated'), named('gone')]
    // A new session has never seen the map, and would go and look for it.
    await tell($, `The map "${map.title}" as it is now, in the form draw_map takes:\n${asDrawn(map)}`)
    await say(
      $,
      `The code changed since the map "${map.title}" was drawn.${old.length > 0 ? ` Changed: ${old.join('; ')}.` : ''}${gone.length > 0 ? ` No longer there: ${gone.join('; ')}.` : ''} ` +
        'Read these again, then draw the whole map again with mcp__wayfence__draw_map. Keep the ids of the boxes that stay.',
      'Pressed update on the map',
    )
  },
  prepare: () => prepare($),
  zoom: async () => {
    const view = await read($, viewAtom)
    const box = chosen(view)
    if (!view.map || !box || view.plan || view.review) return
    const trail = [...(view.trail ?? []), { map: view.map, box: box.id, ...(view.board ? { board: view.board } : {}) }]
    await update($, touchesAtom, () => [])
    // First in front of the box, then the look for its inside: one that comes in between is not missed.
    await update($, viewAtom, () => ({ trail, waiting: box.label }))
    if (await openPart($, view.map, box)) return
    // It is on its way already: asking for it as well would draw it twice.
    const inner = await read($, innerAtom)
    if (inner?.map === view.map.id && inner.todo.includes(box.id)) return
    await askInside($, view.map, box)
  },
  back: async () => {
    const { trail = [] } = await read($, viewAtom)
    const last = trail.at(-1)
    if (!last) return
    const rest = trail.slice(0, -1)
    await update($, touchesAtom, () => [])
    await update($, viewAtom, () => ({ map: last.map, selected: last.box, ...(last.board ? { board: last.board } : {}), ...(rest.length > 0 ? { trail: rest } : {}) }))
    await openPane($, await lookAgain($), true)
    await $.ui.focus({ requestId: PANE, key: boxKey(last.box) })
  },
  walk: async by => {
    const view = await update($, viewAtom, now => walked(now, by))
    await keep($)
    await reveal($, view)
  },
  copy: async () => $.ui.toast((await copyReview($)).startsWith('Copied') ? 'Copied as Markdown.' : 'This terminal has no clipboard. /map pr copy prints the text.'),
  post: async () => {
    $.ui.toast(await postReview($))
    await backToMap($)
  },
  }
}

/** The `editor` setting, as `register` read it. */
let setting = ''

async function editorOf($: EngineInterface): Promise<string> {
  return setting || (await $.env.get('VISUAL')) || (await $.env.get('EDITOR')) || 'code'
}

async function openFile($: EngineInterface): Promise<void> {
  const view = await read($, viewAtom)
  const box = chosen(view)
  const isSure = box?.status === 'checked' && box.ref !== undefined
  const file = isSure ? box.ref?.path : box?.files[0]
  const root = await rootOf($)
  if (box === undefined || file === undefined || !(await $.fs.exists(`${root}/${file}`))) {
    $.ui.toast(box ? `${box.label} has no file to open yet.` : 'There is no box to open.')

    return
  }
  const editor = await editorOf($)
  const { argv, needsTerminal } = openingFor(editor, `${root}/${file}`, isSure ? box.ref?.line : undefined)
  try {
    const { exitCode } = await $.process.run(argv, needsTerminal ? { cwd: root, terminal: true } : { cwd: root })
    if (exitCode !== 0) $.ui.toast(`${argv[0]} stopped with code ${exitCode}.`)
  } catch (error) {
    $.ui.log(`could not open ${file}: ${String(error)}`, { to: 'debug' })
    $.ui.toast(`Could not start "${editor}". Set an editor for Wayfence in /config.`)
  }
}

async function registerCommand($: EngineInterface, name: 'map' | 'fence', description: string, argumentHint: string) {
  try {
    await $.command.register({ name, description, argumentHint })
  } catch {
    // The short name is taken.
    await $.command.register({ name: `wayfence-${name}`, description, argumentHint })
  }
}

export const register: Register = (on, options) => {
  const isStrict = options.strict === true
  const isBlocking = options.block !== false
  setting = typeof options.editor === 'string' ? options.editor : ''

  on('session.start', async ($, e, next) => {
    const started = await next(e)
    // A reload in the middle of a command leaves its variables behind.
    await dropBlock($).catch(error => $.ui.log(`the block's variables could not be cleared: ${String(error)}`, { to: 'debug' }))
    // The one that waited for a test run is gone too.
    await update($, viewAtom, ({ running: _, ...view }) => view)
    await $.tool.register(DRAW_MAP)
    await $.tool.register(PROPOSE_PLAN)
    await registerCommand($, 'map', 'Draw or reopen a map of the code', '[question] | board <question> | run <test command> | list | open <number> | pr | pr copy | pr post | pr <number>')
    await registerCommand($, 'fence', 'Ask for a plan as a map, or manage the fence', '<task> | status | off | on | done')
    const record = await readRecord($, await rootOf($))
    await showFence($)
    const isBack = await restore($, record)
    if (!isBack && record?.isOn) await update($, viewAtom, view => (view.map ? view : { map: record.plan.map, plan: record.plan }))
    // Last, as the map and the fence do without it.
    try {
      await update($, innerAtom, () => null)
      await noteInsides($)
      await $.agent.register({ name: 'insides', description: 'Draws the insides of a Wayfence map', prompt: HELPER_WORDS, tools: ['Read', 'Grep', 'Glob', 'ToolSearch', 'mcp__wayfence__draw_map'], omitClaudeMd: true })
    } catch (error) {
      $.ui.log(`the insides cannot be drawn ahead: ${String(error)}`, { to: 'debug' })
    }

    return started
  })

  on('command.run', { command: ['map', 'wayfence-map'] }, async ($, e) => {
    const question = e.args.trim()
    if (question === '') {
      const view = await read($, viewAtom)
      if (!view.map) return { text: await openSaved($, 1), isTextDisplayOnly: true }
      await openPane($, await lookAgain($), true)

      return { text: `Map: ${view.map.title}`, isTextDisplayOnly: true }
    }
    if (question === 'list') return { text: listText(topMaps(await savedMaps($, await rootOf($))), await $.clock.now()), isTextDisplayOnly: true }
    const [, which] = /^open (\d{1,3})$/.exec(question) ?? []
    if (which !== undefined) return { text: await openSaved($, Number(which)), isTextDisplayOnly: true }
    if (question === 'run') return { text: await record($, ''), isTextDisplayOnly: true }
    const [, command] = /^run\s+(.+)$/s.exec(question) ?? []
    if (command !== undefined) return { text: await record($, command), isTextDisplayOnly: true }
    const [, topic] = /^board\s+(.+)$/s.exec(question) ?? []
    if (question === 'board') return { text: 'What should Claude explain? Try /map board how does login work', isTextDisplayOnly: true }
    if (topic !== undefined) {
      await openPane($, await update($, viewAtom, () => ({ waiting: topic, board: { steps: [] } })), false)
      await say($, BOARD_WORDS(topic), 'Typed /map board')

      return { text: 'Claude is explaining on the board. In the map, the up and down arrows walk through the steps.' }
    }
    if (question === 'pr copy') return { text: await copyReview($), isTextDisplayOnly: true }
    if (question === 'pr post') return { text: await postReview($), isTextDisplayOnly: true }
    const [, number] = /^pr #?(\d{1,9})$/.exec(question) ?? []
    if (number !== undefined) return { text: await openReview($, Number(number)), isTextDisplayOnly: true }
    if (question === 'pr') {
      const branch = await branchOf($, await rootOf($))
      if ('error' in branch) return { text: branch.error }
      await openPane($, await update($, viewAtom, () => ({ waiting: `the changes against ${branch.base}` })), false)
      await say($, REVIEW_WORDS(branch), 'Typed /map pr')
      const loose = branch.loose === 0 ? '' : ` ${branch.loose} uncommitted ${branch.loose === 1 ? 'file is' : 'files are'} not part of it.`

      return { text: `Claude is mapping ${branch.files.length} changed ${branch.files.length === 1 ? 'file' : 'files'} against ${branch.base}.${loose}` }
    }
    const view = await update($, viewAtom, () => ({ waiting: question }))
    await openPane($, view, false)
    await say($, MAP_WORDS(question), 'Typed /map')

    return { text: 'Claude is drawing the map.' }
  })

  on('command.run', { command: ['fence', 'wayfence-fence'] }, async ($, e) => {
    const task = e.args.trim()
    if (task === 'status') return { text: await status($, isStrict, isBlocking), isTextDisplayOnly: true }
    if (task === 'off') return { text: await lift($, false) }
    if (task === 'done') return { text: await lift($, true) }
    if (task === 'on') return { text: await raise($) }
    if (task === '') {
      const record = await readRecord($, await rootOf($))
      const draft = await waiting($)
      const view = await update($, viewAtom, old =>
        draft && old.plan?.state !== 'draft'
          ? { map: draft.plan.map, ...draft }
          : (old.plan && old.plan.state !== 'dropped') || !record?.isOn ? old : { map: record.plan.map, plan: record.plan },
      )
      if (!view.plan) return { text: 'No plan yet. Try /fence make login faster' }
      await openPane($, view, true)

      return { text: `Plan: ${view.plan.name}` }
    }
    await update($, draftAtom, () => null)
    const view = await update($, viewAtom, () => ({ waiting: task }))
    await openPane($, view, false)
    await say($, PLAN_WORDS(task), 'Typed /fence')

    return { text: 'Claude is making a plan. Nothing can be approved but by you.' }
  })

  on('agent.offer', { agent: HELPER }, () => ({ isOffered: false }))
  // Raised for every end, also where it failed or was stopped.
  on('agent.report', async ($, e, next) => {
    if (e.subagentType !== HELPER) return next(e)
    await endInner($)

    return { consumed: 'the maps are with Wayfence already' }
  })

  // The fence. If any of this breaks, the answer is no.
  on('tool.call', async ($, e, next) => {
    const tool = String(e.tool)
    const isOurs = await isHelper($, e.agentId)
    if (isOurs && !(await read($, innerAtom))) return { deny: 'The person stopped this. Do nothing more, and end with the word stopped.' }
    if (OWN.includes(tool)) return next(e)
    if (tool === 'Read' && !isOurs) void touch($, targetOf(e), 'reading')
    if (LOOKING.includes(tool)) return next(e)
    const root = await rootOf($)
    if (!FILE_TOOLS.includes(tool)) {
      const ran = await guardShell($, e, next, root, notesFor($), (await waiting($)) !== undefined)
      await drawTouches($, atRest)
      await showFence($)
      const note = passedBy.get(e.tool_use_id)
      passedBy.delete(e.tool_use_id)

      return withNote(ran, note)
    }
    let note: string | undefined
    if (await waiting($)) {
      const place = await placeOf($, root, targetOf(e))
      // What lies outside the repo, such as Claude's own notes, is no work on the plan.
      if (!place || place.rel !== undefined) {
        const passed = await passDraft($, `change ${place?.rel ?? targetOf(e)}.`)
        if (passed.deny !== undefined) return { deny: passed.deny }
        note = passed.note
      }
    }

    const ran = await guardFile(
      $, e,
      async allowed => {
        await touch($, targetOf(e), 'editing')
        const ran = await next(allowed)
        if (ran.deny === undefined && !ran.isError) await touch($, targetOf(e), 'done')
        else await drawTouches($, atRest)

        return ran
      },
      root, notesFor($),
    )
    await showFence($)

    return withNote(ran, note)
  }).catch(async ($, e, next) => {
    const tool = String(e.tool)
    const why = next.error.kind
    if (!next.called) {
      if (OWN.includes(tool) || LOOKING.includes(tool)) return next(e)

      return { deny: `Wayfence could not check this call (${why}), so it was refused. The person can type /fence off.` }
    }
    const ran = await next(e)
    if (ran.deny !== undefined || ran.isReadOnly || FILE_TOOLS.includes(tool) || LOOKING.includes(tool) || OWN.includes(tool))
      return ran

    return {
      deny:
        `Wayfence could not check what this call changed (${why}). It has already run. ` +
        'Stop, and ask the person to look at git status before anything else.',
    }
  })

  // The block. It stands in front of the check above and never in its place, so when it cannot be put up the command runs.
  if (isBlocking)
    on('tool.run', { tool: SHELLS }, async ($, e, next) => {
      const root = await rootOf($)
      const record = await readRecord($, root)
      if (!record?.isOn || !(await hasGit($, root))) return next(e)
      const made = await rulesFor($, root, record, await isCaseBlind($, root))
      if ('rules' in made) return runBlocked($, e.tool_use_id, () => next(e), made)
      $.ui.log(`no block for this command: ${made.reason}`, { to: 'debug' })

      return next(e)
      // A command that has started is not started again: a second `next` answers with its result.
    }).catch(($, e, next) => next(e))

  on('tool.call', { tool: 'mcp__wayfence__draw_map' }, async ($, e) => drawMap($, e as unknown as RawMap, await isHelper($, e.agentId)))
  on('tool.call', { tool: 'mcp__wayfence__propose_plan' }, ($, e) => proposePlan($, e as unknown as RawPlan))

  // Strict mode, and folders without git, where nothing could be compared.
  on('tool.check', async ($, e, next) => {
    const verdict = await next(e)
    const isCommand = /^(Bash|PowerShell|Monitor|REPL|mcp__.*)$/.test(e.tool) && !OWN.includes(e.tool)
    if (isCommand && e.op === undefined && verdict.decision !== 'deny')
      void touchNamed($, (e.input as { command?: unknown }).command, e.isReadOnly === true)
    if (!isCommand || e.op !== undefined || e.isReadOnly || verdict.decision === 'deny') return verdict
    // Without an id another mod only wants to know. A call of another server says nothing about files.
    if (e.tool_use_id !== undefined && !e.tool.startsWith('mcp__')) {
      const { command } = (e.input ?? {}) as { command?: unknown }
      const passed = await passDraft($, `run a command that can change files${typeof command === 'string' ? `: ${cut(command.replace(/\s+/g, ' ').trim(), 300)}` : '.'}`)
      if (passed.deny !== undefined) return { decision: 'deny', reason: passed.deny }
      if (passed.note !== undefined) passedBy.set(e.tool_use_id, passed.note)
    }
    const root = await rootOf($)
    if (!(await readRecord($, root))?.isOn) return verdict
    if (isStrict) return { decision: 'ask', reason: 'Wayfence strict mode: this command is not read-only.' }
    if (await hasGit($, root)) return verdict

    return { decision: 'ask', reason: 'Wayfence cannot check what this changes, because the folder is not in git.' }
  }).catch(($, e, next) =>
    e.isReadOnly || !/^(Bash|PowerShell|Monitor|REPL|mcp__.*)$/.test(e.tool) || OWN.includes(e.tool)
      ? next(e)
      : { decision: 'deny', reason: 'Wayfence could not check this command, so it was refused.' },
  )

  // The person may have said yes in the message that starts it.
  on('turn.start', ($, e, next) => {
    if (e.agentId === undefined) held = ''

    return next(e)
  })

  on('turn.complete', async ($, e, next) => {
    const done = await next(e)
    if (e.agentId !== undefined) return done
    await drawTouches($, atRest)
    await lookAgain($)
    await guardTurn($, notesFor($))
    await showFence($)
    await keep($)

    return done
  })

  // The close keys sit next to the ones that move into the map.
  on('ui.close', { id: PANE }, async ($, e, next) => {
    const closed = await next(e)
    if (e.origin.kind === 'person' && closed.deny === undefined) {
      isPaneOpen = false
      await keep($)
      const { map, plan } = await read($, viewAtom)
      if (map) $.ui.toast(`Closed. Type ${plan ? '/fence' : '/map'} to bring it back.`)
    }

    return closed
  })

  on('ui.focus', { requestId: PANE }, async ($, e, next) => {
    const moved = await next(e)
    const id = idOfKey(e.element)
    // The box that is selected already may be there for a step that brought no box of its own.
    if (moved.deny === undefined && id !== undefined && id !== shown.selected)
      await update($, viewAtom, view => (chosen(view)?.id === id ? view : goTo(view, id)))

    return moved
  })

  on('ui.key', { component: 'Pane' }, ($, e, next) => {
    if (e.requestId !== PANE || shown.isSaying || (e.key !== 'up' && e.key !== 'down')) return next(e)
    const by = e.key === 'down' ? 1 : -1
    // On a board the arrows go through the steps. At either end nothing happens: the pane's own keys would take the bar off the box.
    if (shown.view.board) {
      if (strolled(shown.view, by) !== shown.view) void update($, viewAtom, view => strolled(view, by)).then(view => reveal($, view)).then(() => keepSoon($))

      return {}
    }
    const at = shown.selected === undefined ? -1 : shown.order.indexOf(shown.selected)
    const id = shown.order[at + by]
    // Past the last box the pane's own keys take over.
    if (id === undefined) return next(e)
    void $.ui.focus({ requestId: PANE, key: boxKey(id) }).then(() => $.ui.scroll({ in: PANE, to: { key: boxKey(id) } }))

    return {}
  })

  // The whole map as JSON says nothing to a person; ctrl+o still shows it.
  on('ui.render', { component: 'ToolUse' }, ($, e, next) => {
    if (!OWN.includes(e.props.tool) || e.props.isExpanded === true) return next(e)
    const { title, name } = e.props.input as { title?: unknown; name?: unknown }

    return next({ ...e, props: { ...e.props, input: { title: String(title ?? name ?? '') } } })
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const [view, touches, open] = [await read($, viewAtom), await read($, touchesAtom), await read($, openAtom)]
    const record = await readRecord($, await rootOf($)).catch(() => undefined)
    const [insides, inner] = [await read($, insidesAtom), await read($, innerAtom)]
    const ready = new Set((view.map?.boxes ?? []).flatMap(box => (insides.includes(placeIn(view.map!.id, box.id)) ? [box.id] : [])))
    const columns = e.props.bodyColumns
    const order = orderOf(view, columns)
    const selected = chosen(view)?.id
    shown = { view, order, ...(selected === undefined ? {} : { selected }), isSaying: view.mode === 'say' }
    const ui = $.ui.resolve(e)

    return drawPane(
      ui as Parameters<typeof drawPane>[0],
      { view, touches, open, columns, isTerminal: e.surface === 'terminal', isFocused: e.props.isFocused, ready, ...(inner && inner.map === (view.map ?? view.trail?.at(-1)?.map)?.id ? { preparing: { done: drawnOf(inner, insides), all: inner.todo.length } } : {}), ...(record?.isOn ? { fence: record.plan.name } : {}) },
      actsFor($),
    )
  }).catch(async ($, e) => {
    // A map that cannot be drawn is still readable.
    const { Box, Text } = $.ui.resolve(e)
    const view = await read($, viewAtom)

    return (
      <Box flexDirection="column">
        {plainText(view).map(line => (
          <Text>{line}</Text>
        ))}
      </Box>
    )
  })
}
