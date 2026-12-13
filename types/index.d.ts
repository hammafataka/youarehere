export type Status = 'checked' | 'guess'
export type Ref = { path: string; line?: number; symbol?: string }

export type Box = {
  /** Stable, so a redraw keeps its place. */
  id: string
  label: string
  /** Exact repo paths. */
  files: string[]
  ref?: Ref
  /** Set by Wayfence, never by Claude. */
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

/** A map drawn step by step: what was said at each, and how much of the map was there after it. */
export type Board = {
  steps: { words: string; boxes: number; arrows: number }[]
  /** The step the person looks at; without it the last one, also when more come. */
  at?: number
}

/** How a box of an older map stands to the code of today. */
export type Stale = 'outdated' | 'gone'

/** A map Wayfence keeps between sessions, outside the repo. */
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

/** Insides that Wayfence's own agent draws beside the conversation. */
export type Inner = { map: string; todo: string[] }

/** The approved plan the fence follows. Wayfence keeps it outside the repo. */
export type FenceRecord = {
  plan: Plan
  isOn: boolean
  /** Files outside the repo the person allowed, absolute. */
  extras: string[]
}

declare module 'claude-code' {
  /** Wayfence's own tools. Their arguments are checked by hand, so they stay loose here. */
  interface McpToolInputs {
    mcp__wayfence__draw_map: Record<string, unknown>
    mcp__wayfence__propose_plan: Record<string, unknown>
  }

  interface PluginState {
    wayfence: {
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
    }
  }
}
