/** What Claude reads about the two tools. Both wait behind ToolSearch. */

const ref = {
  type: 'object',
  description: 'A real place in the code. Give a symbol whenever you give a line: a line alone is not trusted.',
  properties: {
    path: { type: 'string', description: 'Repo path of the file' },
    line: { type: 'integer' },
    symbol: { type: 'string', description: 'A name that stands on or near that line' },
  },
  required: ['path'],
}

const boxes = {
  type: 'array',
  description: 'The parts, 3 to 12 is best. Keep the id of a box that stays when you redraw.',
  items: {
    type: 'object',
    properties: {
      id: { type: 'string' },
      label: { type: 'string', description: 'Two or three words' },
      files: { type: 'array', items: { type: 'string' }, description: 'Every repo file this box stands for' },
      ref,
    },
    required: ['id', 'label'],
  },
}

const arrows = {
  type: 'array',
  description: 'What calls or feeds what. The ref is the place in the code where it happens; without one the arrow is a guess.',
  items: {
    type: 'object',
    properties: { from: { type: 'string' }, to: { type: 'string' }, label: { type: 'string' }, ref },
    required: ['from', 'to'],
  },
}

export const DRAW_MAP = {
  name: 'draw_map',
  title: 'Draw a map',
  description:
    'Draws a map of how code fits together in a pane the person sees and can point at. Read the code first. ' +
    'You Are Here checks every ref: a box whose symbol is not found is shown as a guess, so never invent one. ' +
    'Use arrows. Only when the person asks for the order of events, or for a sequence diagram, send steps instead. ' +
    'The answer is one short line. Do not draw the map again in your reply.',
  inputSchema: {
    type: 'object',
    properties: {
      title: { type: 'string', description: 'Two to four words' },
      boxes,
      arrows,
      changes: {
        type: 'array',
        description: 'Only for a map of what a branch or pull request changes: one entry for each box with changed files. Leave out boxes that stay the same.',
        items: {
          type: 'object',
          properties: {
            box: { type: 'string', description: 'The id of the box' },
            files: { type: 'array', items: { type: 'string' }, description: 'The changed files of this box, exact' },
            why: { type: 'string', description: 'One short sentence: what is different now, and why' },
          },
          required: ['box', 'files', 'why'],
        },
      },
      routine: {
        type: 'array',
        description: 'Only beside changes: changed files a reviewer can skim, such as tests, renames, lockfiles and generated code',
        items: {
          type: 'object',
          properties: { label: { type: 'string' }, files: { type: 'array', items: { type: 'string' } } },
          required: ['label', 'files'],
        },
      },
      say: { type: 'string', description: 'Only for a whiteboard: one or two sentences for this step. Then boxes and arrows hold only what the step adds.' },
      before: { type: 'string', description: 'Only for a step that explains a change: how it was before, one sentence. Look it up, never guess.' },
      show: {
        type: 'object',
        description: 'Only for a whiteboard: the lines of the file as it is today that show what this step says, 12 at most. You Are Here reads them itself.',
        properties: { path: { type: 'string' }, from: { type: 'integer' }, to: { type: 'integer' } },
        required: ['path', 'from', 'to'],
      },
      example: {
        type: 'object',
        description: 'Only for a whiteboard that follows one example: what goes into this step and what comes out, each a few words with made-up values',
        properties: { in: { type: 'string' }, out: { type: 'string' } },
        required: ['in', 'out'],
      },
      correct: { type: 'string', description: 'Only for a step that proves wrong what the list says about this entry: the right sentence for the list, at most 30 words' },
      about: { type: 'string', description: 'Only for a list: one or two sentences on what this app does' },
      topics: {
        type: 'array',
        description: 'Only for a list of what changed, and then without boxes: what the app does differently now, the most important first',
        items: {
          type: 'object',
          properties: {
            title: { type: 'string', description: 'What is different now, eight words at most' },
            now: { type: 'string', description: 'One plain sentence of at most 25 words' },
            commits: { type: 'array', items: { type: 'string' }, description: 'The short hashes this is made of' },
          },
          required: ['title', 'now', 'commits'],
        },
      },
      flows: { type: 'array', items: { type: 'string' }, description: 'Only for a list, and then without boxes: main things that happen in the app, each as a question that starts with What happens when' },
      inside: { type: 'string', description: 'The part or board this belongs to, exactly as you were given it. Leave it out where you were given none.' },
      steps: {
        type: 'array',
        description: 'Only for a sequence diagram: the messages in time order, between at most 5 boxes, in short words',
        items: {
          type: 'object',
          properties: { from: { type: 'string' }, to: { type: 'string' }, label: { type: 'string' }, ref },
          required: ['from', 'to', 'label'],
        },
      },
    },
    required: ['title'],
  },
  searchHint: 'map diagram of code, how does it work, sequence',
}

export const PROPOSE_PLAN = {
  name: 'propose_plan',
  title: 'Propose a plan',
  description:
    'Shows a plan as a map for the person to approve. Once they approve it, only the files in changes can be edited. ' +
    'Read the code first. List every file you will touch, tests, config and docs included. Do not edit anything until they approve. ' +
    'To change a plan, send the whole plan again with the same name, and keep the ids of the boxes that stay.',
  inputSchema: {
    type: 'object',
    properties: {
      name: { type: 'string', description: 'One or two words, such as login' },
      task: { type: 'string', description: 'What the person asked for' },
      boxes,
      arrows,
      changes: {
        type: 'array',
        description: 'One entry for each box that changes',
        items: {
          type: 'object',
          properties: {
            box: { type: 'string', description: 'The id of the box' },
            kind: { type: 'string', enum: ['change', 'new'], description: 'new: every file in it does not exist yet' },
            files: { type: 'array', items: { type: 'string' }, description: 'Exact repo files, no patterns or folders' },
            why: { type: 'string', description: 'One short sentence' },
          },
          required: ['box', 'kind', 'files', 'why'],
        },
      },
    },
    required: ['name', 'task', 'boxes', 'arrows', 'changes'],
  },
  searchHint: 'plan to approve, fence, limit which files change',
}
