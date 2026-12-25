/**
 * A made-up day of one session for the timeline's tracks (`TimelineTracks`): a main track from
 * 09:30 to 23:30 that works until 14:20, waits for a person through seven hours and ten minutes
 * in which no track works, and works again from 21:30; two subagents under it, one waiting for
 * the main session and one with a background command and a subagent of its own; calls and a hook
 * under the main track; one stretch on another card. Each
 * case the harness draws (`timelineSurface.ts`) is this day in one of the tracks' states, and the
 * spec reads its expectations from the same numbers.
 */
import type {
  StripRow,
  TimelineCall,
  TimelineSegment,
  TimelineState,
  TimelineTrack,
} from '@/shared/ui/timelineGeometry.ts'

/** A moment of the day, in the local time the axis names. */
const at = (hours: number, minutes = 0) => new Date(2026, 10, 3, hours, minutes).getTime()
const SECONDS_PER_MINUTE = 60

export const scope = { start: at(9, 30), end: at(23, 30) }
export const doneAt = at(23, 45)
/** The open session's now: its last stretch and its last call still run. */
export const openAt = at(23, 30)

const OWN = { own: true, reference: 'MAIN-41' }
const OTHER = { own: false, reference: 'MAIN-57' }

const stretch = (
  state: TimelineState,
  from: [number, number],
  to: [number, number],
  more: Partial<TimelineSegment> = {},
): TimelineSegment => ({ card: OWN, end: at(...to), start: at(...from), state, ...more })

const mainSegments: TimelineSegment[] = [
  stretch('model', [9, 30], [9, 41]),
  stretch('tool', [9, 41], [9, 52]),
  stretch('model', [9, 52], [10, 5]),
  stretch('subagent', [10, 5], [10, 18]),
  stretch('model', [10, 18], [10, 26]),
  stretch('hook', [10, 26], [10, 31]),
  stretch('human.question', [10, 31], [10, 55]),
  stretch('tool', [10, 55], [11, 40]),
  stretch('compaction', [11, 40], [11, 52]),
  stretch('model', [11, 52], [12, 30], { card: OTHER }),
  stretch('external', [12, 30], [12, 44]),
  stretch('tool', [12, 44], [13, 20]),
  stretch('gap', [13, 20], [13, 28]),
  stretch('model', [13, 28], [14, 20]),
  stretch('human.prompt', [14, 20], [21, 30]),
  stretch('tool', [21, 30], [22, 10]),
  stretch('background', [22, 10], [22, 40]),
  stretch('model', [22, 40], [23, 30]),
]

type Clock = [hours: number, minutes: number]

const call = (
  id: string,
  tool: string,
  [from, to]: [Clock, Clock],
  more: Partial<TimelineCall> = {},
): TimelineCall => {
  const spanSeconds = (at(...to) - at(...from)) / 1000
  return {
    end: at(...to),
    heldSeconds: spanSeconds,
    id,
    kind: 'call',
    ranSeconds: spanSeconds,
    start: at(...from),
    tool,
    ...more,
  }
}

const mainCalls: TimelineCall[] = [
  call(
    'c1',
    'Bash',
    [
      [9, 41],
      [9, 52],
    ],
    { commandClass: 'vcs', program: 'git' },
  ),
  call(
    'h1',
    'PreToolUse',
    [
      [10, 26],
      [10, 31],
    ],
    { kind: 'hook', matcher: 'Bash' },
  ),
  call('c2', 'Read', [
    [11, 2],
    [11, 6],
  ]),
  call(
    'c3',
    'Bash',
    [
      [11, 6],
      [11, 40],
    ],
    { commandClass: 'test', program: 'pytest' },
  ),
  call('c4', 'Edit', [
    [12, 44],
    [12, 50],
  ]),
  call(
    'c5',
    'Bash',
    [
      [12, 50],
      [13, 20],
    ],
    { commandClass: 'lint', program: 'npm' },
  ),
  call(
    'c6',
    'Bash',
    [
      [21, 30],
      [22, 10],
    ],
    { commandClass: 'build', program: 'npm' },
  ),
  call(
    'c7',
    'Bash',
    [
      [22, 10],
      [22, 40],
    ],
    {
      commandClass: 'process',
      heldSeconds: 0,
      heldBackgroundSeconds: 30 * SECONDS_PER_MINUTE,
      program: 'node',
    },
  ),
  call('c8', 'Read', [
    [22, 41],
    [22, 43],
  ]),
]

/** The tracks of the day, the subagents named in the page's language. */
export function dayTracks(language: 'en' | 'ru'): TimelineTrack[] {
  const sub = language === 'en' ? 'subagent' : 'субагент'
  return [
    {
      calls: mainCalls,
      id: 'main',
      name: 'claude 5a0b91e2',
      session: { id: '5a0b91e2-0000-4000-8000-000000000003', agent: null, client: 'claude' },
      parentId: null,
      segments: mainSegments,
    },
    {
      calls: [
        call(
          's1c1',
          'Grep',
          [
            [10, 9],
            [10, 16],
          ],
          { program: null },
        ),
      ],
      id: 'sub-1',
      name: `${sub} 1`,
      parentId: 'main',
      segments: [
        stretch('model', [10, 5], [10, 7]),
        stretch('human.parent', [10, 7], [10, 9]),
        stretch('tool', [10, 9], [10, 16]),
        stretch('model', [10, 16], [10, 18]),
      ],
    },
    {
      calls: [],
      id: 'sub-2',
      name: `${sub} 2`,
      parentId: 'main',
      segments: [
        stretch('model', [11, 2], [11, 10]),
        stretch('subagent', [11, 10], [11, 30]),
        stretch('tool', [11, 30], [11, 34]),
        stretch('background', [11, 34], [11, 38]),
      ],
    },
    {
      calls: [],
      id: 'sub-2a',
      name: `${sub} 2.1`,
      parentId: 'sub-2',
      segments: [stretch('model', [11, 10], [11, 22]), stretch('tool', [11, 22], [11, 30])],
    },
  ]
}

/** The same day still open at `openAt`: its last stretch and call run, its last cards may move. */
export function openTracks(language: 'en' | 'ru'): TimelineTrack[] {
  const [main, ...rest] = dayTracks(language)
  if (!main) return rest
  const segments = main.segments.map((segment, index, all) => {
    if (index === all.length - 1) return { ...segment, end: null, provisional: true }
    return index === all.length - 2 ? { ...segment, provisional: true } : segment
  })
  const calls = [
    ...main.calls,
    call(
      'c9',
      'Bash',
      [
        [23, 20],
        [23, 30],
      ],
      {
        commandClass: 'test',
        end: null,
        heldSeconds: 10 * SECONDS_PER_MINUTE,
        program: 'pytest',
        ranSeconds: null,
      },
    ),
  ]
  return [{ ...main, calls, segments }, ...rest]
}

const stripSpan = (key: string, label: string, from: Clock, to: Clock) => ({
  end: at(...to),
  key,
  label,
  start: at(...from),
})

/** The card's strip over the day: who held the claim, the card's state, its question, no work. */
export function dayStrip(language: 'en' | 'ru'): StripRow[] {
  const en = language === 'en'
  return [
    {
      key: 'claim',
      label: en ? 'Claim' : 'Захват',
      spans: [stripSpan('held', 'claude 5a0b91e2', [9, 30], [23, 30])],
    },
    {
      key: 'state',
      label: en ? 'State' : 'Состояние',
      spans: [
        { ...stripSpan('ready', en ? 'Ready' : 'В очереди', [9, 30], [9, 40]), category: 'ready' },
        {
          ...stripSpan('active', en ? 'In progress' : 'В работе', [9, 40], [23, 30]),
          category: 'active',
        },
      ],
    },
    {
      key: 'question',
      label: en ? 'Question' : 'Вопрос',
      spans: [stripSpan('q1', en ? 'Waits for an answer' : 'Ждёт ответа', [10, 31], [10, 55])],
    },
    {
      key: 'idle',
      label: en ? 'No work' : 'Без работы',
      spans: [
        stripSpan('n1', en ? 'No work' : 'Без работы', [10, 31], [10, 55]),
        stripSpan('n2', en ? 'No work' : 'Без работы', [14, 20], [21, 30]),
      ],
    },
  ]
}
