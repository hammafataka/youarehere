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

export type Change = { box: string; kind: 'change' | 'new'; files: string[]; why: string }

export type Plan = {
  version: 1
  name: string
  task: string
  map: WayMap
  /** These files are the fence. */
  changes: Change[]
  approvedAt?: string
  /** Only an approved plan is kept between sessions. */
  state: 'draft' | 'approved' | 'done'
}

/** What the pane shows. `mode` is `say` while the person types about a box. */
export type View = {
  map?: WayMap
  plan?: Plan
  selected?: string
  mode?: 'say'
  /** What Claude was asked for, until a map arrives. */
  waiting?: string
  /** The change the person asked for in this draft, until Claude offers the plan again. */
  asked?: string
}

/**
 * Claude at a file. `in use`: a command that can write names it. `done`: its
 * content changed. `isChanged` remembers that while it is read again.
 */
export type Touch = { path: string; kind: 'reading' | 'editing' | 'in use' | 'done'; isChanged?: true }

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
      /** Files Claude touched, the latest last. */
      touches: Shaped<Touch[]>
      /** Off-plan changes nobody has accepted, as repo paths. */
      open: Shaped<string[]>
      /** The project folder the session's fence belongs to. */
      root: Shaped<string>
    }
  }
}
