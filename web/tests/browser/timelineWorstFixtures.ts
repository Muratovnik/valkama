/**
 * The worst case the timeline's tracks (`TimelineTracks`) are drawn for, made up: a card worked
 * over three days by one session, from 08:00 on the 3rd to 22:00 on the 5th. Twelve blocks of
 * work stand between waits for a person, eleven of them half an hour or more, so eleven folds
 * stand on the axis; the main track's states run through every look in turn; each wait for a
 * subagent of more than two minutes starts one, the first with four levels of its own subagents
 * under it and every fourth with one, so the tree has six levels; the names are as long as a
 * session's full id and a subagent's task. A card's strip stands over the tracks: two holders of
 * the claim, four states, two questions and a stretch with no work in each fold.
 *
 * The harness draws it as `case=worst` (`timelineSurface.ts`), and `ui-timeline-worst.spec.ts`
 * reads its counts from the constants here.
 */
import type {
  StripRow,
  TimelineCall,
  TimelineSegment,
  TimelineState,
  TimelineTrack,
} from '@/shared/ui/timelineGeometry.ts'

const at = (day: number, hours: number, minutes = 0) =>
  new Date(2026, 10, day, hours, minutes).getTime()
const MINUTE = 60_000

export const worstScope = { start: at(3, 8), end: at(5, 22) }
export const worstDoneAt = at(5, 22, 10)

/** The main track's blocks of work; between two of them it waits for a person. */
const BLOCKS: readonly (readonly [number, number])[] = [
  [at(3, 8), at(3, 9, 40)],
  [at(3, 10, 30), at(3, 12)],
  [at(3, 13, 15), at(3, 15)],
  [at(3, 15, 45), at(3, 18)],
  [at(4, 8, 30), at(4, 10, 10)],
  [at(4, 10, 50), at(4, 12, 40)],
  [at(4, 14), at(4, 16, 30)],
  [at(4, 17, 10), at(4, 19)],
  [at(5, 9), at(5, 11)],
  [at(5, 11, 35), at(5, 13)],
  [at(5, 14, 20), at(5, 17)],
  [at(5, 18), at(5, 22)],
]

/** How many folds the axis draws: every wait between two blocks lasts half an hour or more. */
export const WORST_FOLDS = BLOCKS.length - 1

/** The states the main track's work runs through, in turn. */
const CYCLE: readonly TimelineState[] = [
  'model',
  'tool',
  'model',
  'hook',
  'tool',
  'model',
  'compaction',
  'tool',
  'external',
  'model',
  'tool',
  'gap',
  'model',
  'human.permission',
  'tool',
  'model',
  'human.notice',
  'tool',
  'background',
  'model',
  'human.question',
  'tool',
  'subagent',
  'model',
]

/** The tools the calls run, with a command's class and program where it is a command. */
const TOOLS: readonly (readonly [string, string | null, string | null])[] = [
  ['mcp__valkama__apply_work_item_changes', null, null],
  ['Bash', 'test', 'pytest'],
  ['Bash', 'vcs', 'git'],
  ['Read', null, null],
  ['mcp__plugin_context7_context7__query-docs', null, null],
  ['Bash', 'process', 'node'],
  ['Edit', null, null],
]

const OWN = { own: true, reference: 'MAIN-41' }
const OTHER = { own: false, reference: 'MAIN-57' }

interface Names {
  main: string
  deep: (level: number) => string
  sub: (index: number) => string
}

function namesIn(language: 'en' | 'ru'): Names {
  return {
    deep: (level) => `mcp__valkama__apply_work_item_changes-reviewer-level-${level}`,
    main: 'claude 5a0b91e2-7c3d-4f1e-9b2a-0123456789ab',
    sub: (index) =>
      language === 'en'
        ? `subagent ${index}: review of the timeline tracks at five widths in two languages`
        : `субагент ${index}: проверка интерфейса дорожек шкалы на пяти ширинах и двух языках`,
  }
}

/** A generator of lengths that gives the same day on every run. */
function lengths() {
  let seed = 7
  return () => {
    seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648
    return seed / 2_147_483_648
  }
}

const segment = (start: number, end: number, state: TimelineState): TimelineSegment => ({
  card: OWN,
  end,
  start,
  state,
})

/** Where a subagent stands: its number under its parent, its stretch, its levels and its own. */
interface SubagentPlace {
  /** How many levels of subagents it heads, itself the first. */
  depth: number
  index: number
  /** Its level under the main track, 1 for one the main track starts. */
  level: number
  parentId: string
  span: readonly [number, number]
}

/** A subagent over its span, with `depth` levels of its own subagents under it. */
function subtree(names: Names, place: SubagentPlace): TimelineTrack[] {
  const { depth, index, level, parentId } = place
  const [from, to] = place.span
  const id = `${parentId}/s${index}`
  const share = (part: number) => from + Math.round((to - from) * part)
  const [a, b, c, d] = [share(0.15), share(0.3), share(0.7), share(0.85)]
  const nested = depth > 1
  const spanSeconds = (c - b) / 1000
  const calls: TimelineCall[] = nested
    ? []
    : [
        {
          end: c,
          heldSeconds: spanSeconds,
          id: `${id}c`,
          kind: 'call',
          ranSeconds: spanSeconds,
          start: b,
          tool: 'Grep',
        },
      ]
  const track: TimelineTrack = {
    calls,
    id,
    name: level === 1 ? names.sub(index) : names.deep(level),
    parentId,
    segments: [
      segment(from, a, 'model'),
      segment(a, b, 'human.parent'),
      segment(b, c, nested ? 'subagent' : 'tool'),
      segment(c, d, 'background'),
      segment(d, to, 'model'),
    ],
  }
  const below = {
    depth: depth - 1,
    index: 1,
    level: level + 1,
    parentId: id,
    span: [b, c] as const,
  }
  return [track, ...(nested ? subtree(names, below) : [])]
}

/** The levels of subagents under the `count`-th one the main track starts. */
const depthOf = (count: number) => {
  if (count === 1) return 5
  return count % 4 === 0 ? 2 : 1
}

/** How long a stretch of a state lasts: a hook half a minute, a wait for a subagent or a person
    longer than a step of work. The first draw of `next` is made for every state. */
function lengthOf(state: TimelineState, next: () => number) {
  const work = Math.round((1 + next() * 3) * MINUTE)
  if (state === 'hook') return 30_000
  if (state === 'subagent') return Math.round((8 + next() * 10) * MINUTE)
  if (state === 'human.question') return Math.round((4 + next() * 10) * MINUTE)
  return work
}

/** The call a stretch of a tool or a hook is, the `count`-th of the track's calls. */
function callOf(state: 'hook' | 'tool', [start, end]: readonly [number, number], count: number) {
  const [tool, commandClass, program] = TOOLS[count % TOOLS.length] ?? ['Read', null, null]
  const hook = state === 'hook'
  const spanSeconds = (end - start) / 1000
  return {
    end,
    heldSeconds: spanSeconds,
    id: `c${count + 1}`,
    kind: hook ? 'hook' : 'call',
    ranSeconds: spanSeconds,
    start,
    tool: hook ? 'PreToolUse' : tool,
    ...(hook ? { matcher: 'Bash' } : {}),
    ...(commandClass && !hook ? { commandClass, program } : {}),
  } satisfies TimelineCall
}

/** The main track as it is drawn up: its stretches, its calls and the subagents it started. */
interface MainTrack {
  calls: TimelineCall[]
  segments: TimelineSegment[]
  step: number
  subagents: TimelineTrack[]
}

/** One block of work, its states in turn from where the cycle stands. */
function workBlock(
  main: MainTrack,
  block: readonly [number, number],
  names: Names,
  next: () => number,
) {
  const [from, to] = block
  for (let start = from; start < to;) {
    const state = CYCLE[main.step % CYCLE.length] ?? 'model'
    main.step += 1
    const end = Math.min(start + lengthOf(state, next), to)
    main.segments.push({ card: main.step % 37 === 0 ? OTHER : OWN, end, start, state })
    if (state === 'tool' || state === 'hook')
      main.calls.push(callOf(state, [start, end], main.calls.length))
    if (state === 'subagent' && end - start > 2 * MINUTE) {
      const index = main.subagents.filter((track) => track.parentId === 'main').length + 1
      const span = [start, end] as const
      main.subagents.push(
        ...subtree(names, { depth: depthOf(index), index, level: 1, parentId: 'main', span }),
      )
    }
    start = end
  }
}

/** The tracks of the three days, the subagents named in the page's language. */
export function worstTracks(language: 'en' | 'ru'): TimelineTrack[] {
  const names = namesIn(language)
  const next = lengths()
  const main: MainTrack = { calls: [], segments: [], step: 0, subagents: [] }
  let reached = worstScope.start
  for (const block of BLOCKS) {
    if (reached < block[0]) main.segments.push(segment(reached, block[0], 'human.prompt'))
    workBlock(main, block, names, next)
    reached = block[1]
  }
  const { calls, segments, subagents } = main
  return [{ calls, id: 'main', name: names.main, parentId: null, segments }, ...subagents]
}

const span = (key: string, label: string, start: number, end: number) => ({
  end,
  key,
  label,
  start,
})

/** The card's strip over the three days. */
export function worstStrip(language: 'en' | 'ru'): StripRow[] {
  const en = language === 'en'
  const noWork = en ? 'No work' : 'Без работы'
  return [
    {
      key: 'claim',
      label: en ? 'Claim held by the session' : 'Захват сессией исполнителя',
      spans: [
        span('h1', 'claude 5a0b91e2-7c3d-4f1e-9b2a-0123456789ab', at(3, 8), at(4, 12)),
        span('h2', 'codex 019a7f3e-5b2c-7d10-8e4f-abcdef012345', at(4, 12), at(5, 22)),
      ],
    },
    {
      key: 'state',
      label: en ? 'State' : 'Состояние',
      spans: [
        { ...span('ready', en ? 'Ready' : 'В очереди', at(3, 8), at(3, 8, 20)), category: 'ready' },
        {
          ...span('active', en ? 'In progress' : 'В работе', at(3, 8, 20), at(4, 10)),
          category: 'active',
        },
        {
          ...span('review', en ? 'In review' : 'На проверке', at(4, 10), at(4, 11)),
          category: 'review',
        },
        {
          ...span('active2', en ? 'In progress' : 'В работе', at(4, 11), at(5, 22)),
          category: 'active',
        },
      ],
    },
    {
      key: 'question',
      label: en ? 'Question to the owner' : 'Вопрос владельцу',
      spans: [
        span('q1', en ? 'Waits for an answer' : 'Ждёт ответа', at(3, 11), at(3, 11, 40)),
        span('q2', en ? 'Waits for an answer' : 'Ждёт ответа', at(4, 14, 10), at(4, 16)),
      ],
    },
    {
      key: 'idle',
      label: noWork,
      spans: BLOCKS.slice(1).map(([from], index) =>
        span(`n${index}`, noWork, BLOCKS[index]?.[1] ?? from, from),
      ),
    },
  ]
}
