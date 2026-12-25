/**
 * What each mark of a timeline lane (`TimelineLane`) is: the stretch it covers, how it is painted,
 * what a reader is told of it — its name to assistive technology and its hint, by the one hint
 * system — for a track's states, its calls and a row of a card's strip. The words come in from
 * the component that holds the catalogue, so this stays free of it.
 */
import type { SeriesSlot } from '@/shared/lib/seriesColors.ts'
import type {
  LookHeight,
  LookPaint,
  StripRow,
  TimelineCall,
  TimelineCard,
  TimelineState,
  TimelineTrack,
} from '@/shared/ui/timelineGeometry.ts'
import { endOf, heightOf, lookOf, paintOf } from '@/shared/ui/timelineGeometry.ts'
import type { TooltipRow, TooltipValue } from '@/shared/ui/tooltipAnchors.ts'

/** One mark of a lane, by the stretch it covers. */
export interface LaneMark {
  /** Null while it runs: it is drawn to now, hatched, since its figure is not final. */
  end: number | null
  hint: TooltipValue
  key: string
  /** What the mark is, for its paint and for a test: a state's look, `call`, `hook`, a strip row. */
  look: string
  /** The mark's whole sentence, which assistive technology reads as its name. */
  name: string
  slot: SeriesSlot
  start: number
  /** The category of the card's state a strip's span stood in, which its marker's tone reads. */
  category?: string
  /** How tall a track's state stands in its lane: work whole, what is observed outside it low. */
  height?: LookHeight
  /** On another card than the one the timeline is about. */
  muted?: boolean
  /** Its card may still move: an underline marks it. */
  provisional?: boolean
  selected?: boolean
  /** The words drawn inside it, on a strip's row. */
  text?: string
  tone?: LookPaint['tone']
}

/** The catalogue's words the marks are told with. */
export interface MarkWords {
  calls: {
    held: string
    ran: string
    unnamed: string
    background?: string
    hook: (event: string) => string
  }
  /** What a pixel that shows one look for several stretches says over them, and under them. */
  column: { head: string; note: string }
  outsideClaim: string
  provisional: string
  running: string
  card: (card: TimelineCard) => string
  /** How long a strip's span stood in its state. */
  inState: (length: string) => string
  /** How long, in the app's one way of saying it. */
  length: (milliseconds: number) => string
  /** From its start to its end, or to now while it runs. */
  span: (start: number, end: number | null) => string
  state: (state: TimelineState) => string
}

const sentence = (parts: readonly (string | undefined)[]) =>
  parts.filter((part): part is string => Boolean(part)).join(', ')

/** A track's stretches of state, each its look's paint, with its card and its marks of not final. */
export function stateMarks(track: TimelineTrack, now: number, words: MarkWords): LaneMark[] {
  return track.segments.map((segment, index) => {
    const look = lookOf(segment.state)
    const paint = paintOf(look)
    const state = words.state(segment.state)
    const length = words.length(endOf(segment, now) - segment.start)
    const span = words.span(segment.start, segment.end)
    const notes = [
      segment.card ? words.card(segment.card) : undefined,
      segment.outsideClaim ? words.outsideClaim : undefined,
      segment.end === null ? words.running : undefined,
      segment.provisional ? words.provisional : undefined,
    ].filter((note): note is string => Boolean(note))
    const name = sentence([state, span, length, ...notes])
    return {
      end: segment.end,
      hint: {
        text: name,
        body: {
          head: { name: state, figure: length, ...(paint.tone ? {} : { slot: paint.slot }) },
          quiet: [{ name: span }],
          rows: [],
          notes,
        },
      },
      height: heightOf(look),
      key: `${track.id}:${index}`,
      look,
      muted: segment.card ? segment.card.own === false : undefined,
      name,
      provisional: segment.provisional,
      slot: paint.slot,
      start: segment.start,
      tone: paint.tone,
    }
  })
}

/** What a call is called: its tool and its command's class, or for a hook the event it ran on. */
function callName(call: TimelineCall, words: MarkWords) {
  if (call.kind === 'hook') return words.calls.hook(call.tool)
  return call.commandClass ? `${call.tool} · ${call.commandClass}` : call.tool
}

/** A track's calls and hooks: how long each held its agent and how long it ran. */
export function callMarks(track: TimelineTrack, now: number, words: MarkWords): LaneMark[] {
  const duration = (seconds: number) => words.length(seconds * 1000)
  return track.calls.map((call) => {
    const look = call.kind
    const paint = paintOf(call.kind === 'hook' ? 'hook' : 'tool')
    const title = callName(call, words)
    const program = call.matcher ?? call.program ?? words.calls.unnamed
    const span = words.span(call.start, call.end)
    const held = duration(call.heldSeconds)
    const ran =
      call.ranSeconds === null || call.ranSeconds === undefined
        ? words.running
        : duration(call.ranSeconds)
    const background =
      call.heldBackgroundSeconds && words.calls.background
        ? [{ name: words.calls.background, figure: duration(call.heldBackgroundSeconds) }]
        : []
    const rows = [
      { name: words.calls.held, figure: held },
      ...background,
      { name: words.calls.ran, figure: ran },
    ]
    const name = sentence([
      title,
      program,
      span,
      ...rows.map(({ name, figure }) => `${name} ${figure}`),
    ])
    return {
      end: call.end,
      hint: {
        text: name,
        body: {
          head: { name: title, figure: words.length(endOf(call, now) - call.start) },
          quiet: [{ name: program }, { name: span }],
          rows,
        },
      },
      key: `${track.id}:call:${call.id}`,
      selected: track.selected && call.selected,
      look,
      name,
      slot: paint.slot,
      start: call.start,
      tone: paint.tone,
    }
  })
}

/**
 * How each row of a card's strip is painted: who holds the claim, its state, its question, no
 * work. A strip writes its words inside its spans in the ground's ink, so every row is a fill
 * those words stand on at 4.5:1 or more. The hues are the lanes' and the legend over them says
 * what each is, so a row takes one only where it means the same: a question, the wait for a
 * person. The rest are neutral under their rows' names, a state with its category's marker along
 * its top. No work is never the gap's outline, which says nothing was observed, while no work was.
 */
export const STRIP_PAINTS: Readonly<Record<string, LookPaint>> = {
  claim: { slot: 'apart', tone: 'quiet' },
  state: { slot: 'apart', tone: 'quiet' },
  question: { slot: paintOf('human').slot },
  idle: { slot: 'apart', tone: 'quiet' },
}

/** A row of a card's strip: each span named inside itself where it fits, and how long it stood. */
export function stripMarks(row: StripRow, words: MarkWords): LaneMark[] {
  const paint = STRIP_PAINTS[row.key] ?? { slot: 'apart', tone: 'quiet' }
  return row.spans.map((span) => {
    const length = words.length(span.end - span.start)
    const when = words.span(span.start, span.end)
    const stood = words.inState(length)
    const name = sentence([row.label, span.label, when, stood])
    return {
      end: span.end,
      hint: {
        text: name,
        body: { head: { name: span.label }, quiet: [{ name: when }, { name: stood }], rows: [] },
      },
      key: `${row.key}:${span.key}`,
      look: row.key,
      name,
      slot: paint.slot,
      start: span.start,
      text: span.label,
      tone: paint.tone,
      ...(span.category === undefined ? {} : { category: span.category }),
    }
  })
}

/**
 * The hint of a pixel that shows one look for the stretches standing in it (`pixelColumns`): each
 * of them as its own hint heads it, its state and how long it stood, in the order they come, and
 * a note that the pixel shows the one that took most of it.
 */
export function columnHint(marks: readonly LaneMark[], words: MarkWords): TooltipValue {
  const rows = marks.map((mark): TooltipRow => {
    const hint = mark.hint
    return typeof hint === 'object' && hint?.body ? hint.body.head : { name: mark.name }
  })
  return {
    text: sentence([words.column.head, ...marks.map((mark) => mark.name)]),
    body: { head: { name: words.column.head }, rows, notes: [words.column.note] },
  }
}
