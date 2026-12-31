export type Status = 'checked' | 'guess'
export type Ref = { path: string; line?: number; symbol?: string }

export type Box = {
  /** Stable, so a redraw keeps its place. */
  id: string
  label: string
  /** Exact repo paths. */
  files: string[]
  ref?: Ref
  /** Set by You Are Here, never by Claude. */
  status: Status
}

export type Arrow = { from: string; to: string; label?: string; ref?: Ref; status: Status }

/** One message of a sequence diagram, in time order. */
export type Step = { from: string; to: string; label: string; ref?: Ref; status: Status }

export type WayMap = {
  version: 1
  id: string
  title: string
  boxes: Box[]
  arrows: Arrow[]
  /** Present on a sequence diagram, which draws these in place of the arrows. */
  steps?: Step[]
  /** Present on a list, which is drawn in place of the boxes. */
  recap?: Recap
}

export type Change = { box: string; kind: 'change' | 'new' | 'removed'; files: string[]; why: string }

/** One file that differs between two commits, as git tells it. */
export type FileChange = {
  path: string
  kind: 'new' | 'change' | 'removed' | 'renamed'
  /** Its old path, when it was renamed. */
  was?: string
  added: number
  gone: number
}

/** What a branch changes, grouped by Claude and checked against git. */
export type Review = {
  /** The branch it is compared with. */
  base: string
  /** The commits it is read between. */
  from: string
  head: string
  files: FileChange[]
  changes: Change[]
  routine: { label: string; files: string[] }[]
  /** Changed files that are in no group. */
  missing: string[]
  /** Changed files outside the approved plan the branch was made under. */
  strays?: { plan: string; files: string[] }
  /** The pull request it was opened from. Its words are somebody else's, so Claude never gets them. */
  pull?: { number: number; isUnread?: true }
}

export type Plan = {
  version: 1
  name: string
  task: string
  map: WayMap
  /** These files are the fence. */
  changes: Change[]
  approvedAt?: string
  /** Only an approved plan is kept between sessions. `dropped`: the person went on without it. */
  state: 'draft' | 'approved' | 'done' | 'dropped'
}

/** One commit, as git tells it. */
export type Commit = { hash: string; at: string; subject: string }

/** The time a list of changes is about. All of it comes from git. */
export type Past = {
  /** The time in the person's words. */
  asked: string
  /** Its first day. */
  since: string
  /** The commit that stood before it, or git's empty tree where the project began in it. */
  base: string
  head: string
  /** Commits since then, without merges and bots. */
  count: number
}

/** Something the app does differently now. `count` is of its commits, and `last` the day of the latest. */
export type Topic = { now: string; commits: string[]; count: number; last: string }

/**
 * A list to read before the code: what changed in a while, and how the main things work. Its entries are the
 * boxes of a map that is never drawn, so each one has an inside like any other box: the board that explains it.
 */
export type Recap = {
  about: string
  /** Missing on a list for somebody new to the project. */
  past?: Past
  /** By box. A box that is not here asks how something works. */
  topics: Record<string, Topic>
  /** The commits that no topic is about. */
  rest?: { count: number; bots: number; words: string }
}

/** One row of code. `was` and `is` are its line before and now. */
export type CodeRow = { sign: ' ' | '+' | '-'; was: number; is: number; text: string }

/** The code a step stands on. Its text comes from git or the file, never from Claude. */
export type Snippet = {
  path: string
  rows: CodeRow[]
  /** How many rows changed there in all. */
  changed: number
  /** How it stands to the start of the period, where that was asked and git knows. */
  kind?: 'new' | 'changed'
  /** What git says of it: the commit that wrote it, or that it did not change. */
  note: string
}

export type BoardStep = {
  words: string
  boxes: number
  arrows: number
  /** How it was at the start of the period. */
  before?: string
  /** What goes in and comes out, made up by Claude. */
  example?: { in: string; out: string }
  code?: Snippet
}

/** A map drawn step by step: what was said at each, and how much of the map was there after it. */
export type Board = {
  steps: BoardStep[]
  /** The step the person looks at; without it the last one. */
  at?: number
  /** What it was asked to explain, so that it can be asked again. */
  ask?: string
  /** Not all steps have come. */
  isHalf?: true
}

/** How a box of an older map stands to the code of today. */
export type Stale = 'outdated' | 'gone'

/** A map You Are Here keeps between sessions, outside the repo. */
export type SavedMap = {
  id: string
  /** The folder it was drawn in. */
  root: string
  at: number
  map: WayMap
  /** What each box stood on when it was drawn. */
  prints: Record<string, string>
  board?: Board
  /** The box of another map that this one looks inside. */
  parent?: { map: string; box: string }
}

/** Whether the code of a box ran in a test run, and how often where that was counted. */
export type Ran = { isRun: boolean; times?: number }

/** One run of the person's own test command, on the map that was open. */
export type Run = { command: string; exit: number; boxes: Record<string, Ran>; arrows: (boolean | null)[] }

/** What the pane shows. `mode` is `say` while the person types about a box. */
export type View = {
  map?: WayMap
  plan?: Plan
  /** Set on a map of what a branch changes. */
  review?: Review
  board?: Board
  /** The board that Claude adds steps to, while it is the one on screen. */
  growing?: string
  run?: Run
  /** The test command that is running now. */
  running?: string
  /** Why the last test run marked nothing. */
  failure?: string
  /** Boxes whose code changed since the map was drawn. */
  stale?: Record<string, Stale>
  selected?: string
  mode?: 'say'
  /** The maps above this one, the top first, each with the box that was gone into. */
  trail?: { map: WayMap; box: string; board?: Board }[]
  /** What Claude was asked for, until a map arrives. */
  waiting?: string
  /** Claude stopped, and no map came. */
  isIdle?: true
  /** The change the person asked for in this draft, until Claude offers the plan again. */
  asked?: string
}

/** The view as it is noted in the conversation, for the next process of the session. */
export type Kept = {
  version: 1
  /** Whether the pane was open. */
  isOpen: boolean
  /** Missing where it was too large to note. */
  view?: View
  open: string[]
  touches: Touch[]
}

/**
 * Claude at a file. `in use`: a command that can write names it. `done`: its
 * content changed. `isChanged` remembers that while it is read again.
 */
export type Touch = { path: string; kind: 'reading' | 'editing' | 'in use' | 'done'; isChanged?: true }

/** Insides that You Are Here's own agent draws beside the conversation. */
export type Inner = { map: string; todo: string[] }

/** The approved plan the fence follows. You Are Here keeps it outside the repo. */
export type FenceRecord = {
  plan: Plan
  isOn: boolean
  /** Files outside the repo the person allowed, absolute. */
  extras: string[]
}

declare module 'claude-code' {
  /** You Are Here's own tools. Their arguments are checked by hand, so they stay loose here. */
  interface McpToolInputs {
    mcp__youarehere__draw_map: Record<string, unknown>
    mcp__youarehere__propose_plan: Record<string, unknown>
  }

  interface PluginState {
    youarehere: {
      view: Shaped<View>
      /** The plan that waits for the person's yes, as it was last shown. */
      draft: Shaped<View | null>
      /** Files Claude touched, the latest last. */
      touches: Shaped<Touch[]>
      /** Off-plan changes nobody has accepted, as repo paths. */
      open: Shaped<string[]>
      /** The project folder the session's fence belongs to. */
      root: Shaped<string>
      /** Boxes whose inside is drawn, each as `placeIn` writes it. */
      insides: Shaped<string[]>
      /** The drawing of all insides of one map, while it runs. */
      inner: Shaped<Inner | null>
      /** Boards that Claude adds steps to, by the name it knows them by. With `ask` alone, no step is there yet. */
      growing: Shaped<Record<string, SavedMap | { ask: string }>>
      /** The time the list that was asked for last is about, or null where it is for somebody new. */
      asked: Shaped<{ past: Past | null } | null>
    }
  }
}
