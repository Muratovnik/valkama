/**
 * The arithmetic behind the timeline's tracks (`TimelineTracks`), kept apart from what draws it so
 * a test can hold every number a reader is shown: which stretches of no work fold into a mark of
 * one width, where a moment stands on the axis at a zoom, how a zoom keeps the moment under the
 * pointer where it stood, which moments the axis names, how busy each stretch of the overview is,
 * and which part of a track the keyboard reaches next.
 *
 * Time is in milliseconds since the epoch, a place on the axis in pixels. Nothing here formats a
 * value or knows a word.
 */
import type { SeriesSlot, SeriesTone } from '@/shared/lib/seriesColors.ts'

/**
 * The five states a track is busy in, in the order the legend names them: four of work and the
 * run's own background command, which is no idle time though it is no work either.
 */
const WORK_STATES = ['model', 'tool', 'hook', 'compaction', 'background'] as const
type WorkState = (typeof WORK_STATES)[number]

/** What a person is waited for: a message, an answer, a permission, or after a notice. */
const HUMAN_STATES = ['human.prompt', 'human.question', 'human.permission', 'human.notice'] as const
type HumanState = (typeof HUMAN_STATES)[number]

/**
 * What another agent is waited for: a subagent the track started, or, on a subagent's own track,
 * the main session (`human.parent`, so named by the clock that counts it, though no person waits).
 */
const AGENT_STATES = ['subagent', 'human.parent'] as const
type AgentState = (typeof AGENT_STATES)[number]

/** A state a track's time is in: work, a wait, or no observation (`gap`). */
export type TimelineState = WorkState | HumanState | AgentState | 'external' | 'gap'

/**
 * How a state looks, which is what the legend names: each state of work by itself, every wait for
 * a person as one look and every wait for another agent as another, whose kind the hint says, and
 * the wait for the model service and the gap each by itself. A subagent's track draws the same
 * looks as the main one's, its own background command among its work.
 */
export type StateLook = WorkState | 'human' | 'agent' | 'external' | 'gap'

export const LOOKS: readonly StateLook[] = [...WORK_STATES, 'human', 'agent', 'external', 'gap']

const isWork = (state: TimelineState): state is WorkState =>
  (WORK_STATES as readonly string[]).includes(state)

const lookOfWait = (state: TimelineState) =>
  (AGENT_STATES as readonly string[]).includes(state) ? 'agent' : (state as StateLook)

export const lookOf = (state: TimelineState): StateLook =>
  (HUMAN_STATES as readonly string[]).includes(state) ? 'human' : lookOfWait(state)

/**
 * How tall a look stands in a track's lane (`TimelineLane`), the first sign of what it is, which
 * needs no colour and holds at any width, a mark one pixel wide too: work fills the lane's band,
 * time observed outside work — a person, the model service, another agent, the run's own
 * background command — stands as its lower half, and the gap, where nothing was observed, is an
 * outline round the whole band.
 */
export type LookHeight = 'full' | 'low'

const LOW_LOOKS: ReadonlySet<StateLook> = new Set(['background', 'human', 'agent', 'external'])

export const heightOf = (look: StateLook): LookHeight => (LOW_LOOKS.has(look) ? 'low' : 'full')

/**
 * How a look is painted (`seriesFill.css`). Two looks of one height may stand side by side in a
 * lane, so each such pair stays as far apart as the palette's neighbours in a stack must
 * (`seriesColors.test.ts`): an OKLab distance of 0.15 to an ordinary eye and of 0.08 under
 * protanopia and deuteranopia; two looks of two heights are told apart by their height first.
 * Every look but the gap stands at 3:1 or more on the ground, as a chart's mark does. Work is
 * solid, three states in a hue and compaction, the rarest, in the light neutral. Outside work, a
 * wait for another agent is the darker neutral and one for the model service the sixth hue, both
 * solid, while a wait for a person and the background command take the soft tone of their hues,
 * a quarter toward the ground: the background's blue, solid, stood too near the sixth hue. The
 * gap is bare — the ground with a dim outline, since nothing was observed there.
 */
export interface LookPaint {
  slot: SeriesSlot
  tone?: SeriesTone
}

const PAINTS: Readonly<Record<StateLook, LookPaint>> = {
  compaction: { slot: 'apart' },
  hook: { slot: 3 },
  model: { slot: 4 },
  tool: { slot: 5 },
  agent: { slot: 'other' },
  background: { slot: 1, tone: 'soft' },
  external: { slot: 6 },
  human: { slot: 2, tone: 'soft' },
  gap: { slot: 'apart', tone: 'bare' },
}

export const paintOf = (look: StateLook): LookPaint => PAINTS[look]

/** A stretch of time, from its start to its end. */
export interface Span {
  end: number
  start: number
}

/** A card a stretch of time went to. */
export interface TimelineCard {
  reference: string
  /** Whether it is the card the timeline is about, where it is about one; another is muted. */
  own?: boolean
  title?: string
}

/** One stretch of a track in one state. */
export interface TimelineSegment {
  /** Null while it runs: it reaches now, and its figure is not final. */
  end: number | null
  start: number
  state: TimelineState
  /** The card the ledger gives the stretch. */
  card?: TimelineCard
  /** Outside the claim of its card, on a timeline of a session. */
  outsideClaim?: boolean
  /** Its card may still move with the next write of its agent. */
  provisional?: boolean
}

/** One call of a tool, or one hook run outside a call. */
export interface TimelineCall {
  /** Null while it runs. */
  end: number | null
  /** How long it held its agent, on the critical path. */
  heldSeconds: number
  id: string
  kind: 'call' | 'hook'
  start: number
  /** The tool, or for a hook the event it ran on. */
  tool: string
  /** A shell command's class, from the closed dictionary. */
  commandClass?: string
  /** Agent time held by this call after it moved to the background. */
  heldBackgroundSeconds?: number
  /** What a hook matched, as the tool it ran for. */
  matcher?: string
  /** The program a command or a hook ran; null where no name passed. */
  program?: string | null
  /** How long it ran itself, beside other calls; null while it runs. */
  ranSeconds?: number | null
  selected?: boolean
}

/** A span of a row of a card's strip: who holds it, its state, its question, time with no work. */
interface StripSpan extends Span {
  key: string
  label: string
  /** The category of the state a card stood in over the span, on the strip's row of states: the
      tone of its marker (`STATE_PRESENTATION['work-item-state']`). */
  category?: string
}

/** One track: a session or a subagent, under the track that started it. */
export interface TimelineTrack {
  calls: readonly TimelineCall[]
  id: string
  name: string
  parentId: string | null
  segments: readonly TimelineSegment[]
  selected?: boolean
  session?: string
}

/** A row of a card's strip over its tracks. */
export interface StripRow {
  key: string
  label: string
  spans: readonly StripSpan[]
  tree?: { id: string; parentId?: string | null }
}

/** A stretch of no work this long or longer folds into one mark. */
const FOLD_AFTER = 30 * 60_000

/** How wide a fold's mark stands on the tracks and on the overview, in pixels. */
export const FOLD_WIDTH = 56
export const OVERVIEW_FOLD_WIDTH = 16

/** The end of a stretch: its own, or now while it runs. */
export const endOf = (part: { end: number | null }, now: number) => part.end ?? now

/**
 * The stretches of the scope where no track works, `least` long or longer, in order: each folds
 * into one mark, since the hours of a night tell nothing a reader looks for.
 */
export function idleFolds(
  tracks: readonly TimelineTrack[],
  scope: Span,
  now: number,
  least = FOLD_AFTER,
): Span[] {
  const work = tracks
    .flatMap((track) => track.segments)
    .filter((segment) => isWork(segment.state))
    .map((segment) => ({
      start: Math.max(scope.start, segment.start),
      end: Math.min(scope.end, endOf(segment, now)),
    }))
    .filter((span) => span.end > span.start)
    .sort((left, right) => left.start - right.start)
  const folds: Span[] = []
  let reached = scope.start
  for (const span of [...work, { start: scope.end, end: scope.end }]) {
    if (span.start - reached >= least) folds.push({ start: reached, end: span.start })
    reached = Math.max(reached, span.end)
  }
  return folds
}

/** A scope laid along an axis: live time at `perMs` pixels a millisecond, each fold `foldWidth` wide. */
export interface TimeScale {
  folds: readonly Span[]
  foldWidth: number
  perMs: number
  scope: Span
}

/** A field the tracks are drawn in: a scale without its zoom, and how wide the field stands. */
export interface TimeField extends Omit<TimeScale, 'perMs'> {
  width: number
}

/** How long the scope runs outside its folds. */
const liveLength = (scope: Span, folds: readonly Span[]) =>
  scope.end - scope.start - folds.reduce((sum, fold) => sum + fold.end - fold.start, 0)

/** How wide the whole scope stands on its scale. */
export const scaleWidth = (scale: TimeScale) =>
  liveLength(scale.scope, scale.folds) * scale.perMs + scale.folds.length * scale.foldWidth

/** Where a moment stands on the scale: inside a fold, along the fold's mark in proportion. */
export function xAt(scale: TimeScale, at: number): number {
  const { folds, foldWidth, perMs, scope } = scale
  let x = 0
  let from = scope.start
  for (const fold of folds) {
    if (at <= fold.start) break
    x += (fold.start - from) * perMs
    if (at < fold.end) return x + ((at - fold.start) / (fold.end - fold.start)) * foldWidth
    x += foldWidth
    from = fold.end
  }
  return x + (Math.min(at, scope.end) - from) * perMs
}

/** The moment at a place on the scale: the inverse of `xAt`. */
export function timeAt(scale: TimeScale, x: number): number {
  const { folds, foldWidth, perMs, scope } = scale
  let reached = 0
  let from = scope.start
  for (const fold of folds) {
    const live = (fold.start - from) * perMs
    if (x <= reached + live) break
    reached += live
    if (x < reached + foldWidth)
      return fold.start + ((x - reached) / foldWidth) * (fold.end - fold.start)
    reached += foldWidth
    from = fold.end
  }
  return Math.min(scope.end, from + (x - reached) / perMs)
}

/** What a track field shows: the scale's zoom and how far into it the field's start stands. */
export interface TimeView {
  offset: number
  perMs: number
}

/** The most a view zooms in: twenty pixels a second, unless even the full scope is shorter. */
export const MOST_PER_MS = 20 / 1000

/** The width a fold's mark takes in a field: its own, or less where many folds share a narrow one. */
export const foldRoom = (folds: number, width: number, wanted: number) =>
  folds ? Math.min(wanted, width / (4 * folds)) : wanted

/** The field's scale at a zoom. */
export const scaleOf = (field: TimeField, view: { perMs: number }): TimeScale => ({
  folds: field.folds,
  foldWidth: field.foldWidth,
  perMs: view.perMs,
  scope: field.scope,
})

/** The zoom that shows the whole scope across the field. */
export function fitPerMs(field: TimeField) {
  const live = liveLength(field.scope, field.folds)
  const room = field.width - field.folds.length * field.foldWidth
  return live > 0 && room > 0 ? room / live : MOST_PER_MS
}

/** The view kept inside the scope: fitting the whole takes precedence over the detail limit. */
export function clampView(view: TimeView, field: TimeField): TimeView {
  const perMs = Math.max(fitPerMs(field), Math.min(MOST_PER_MS, view.perMs))
  const total = scaleWidth(scaleOf(field, { perMs }))
  const offset = Math.min(Math.max(0, view.offset), Math.max(0, total - field.width))
  return { offset, perMs }
}

/**
 * The view zoomed by `factor` about the place `anchor` pixels into the field: the moment there
 * stays there, unless the scope's ends hold the view.
 */
export function zoomView(view: TimeView, factor: number, anchor: number, field: TimeField) {
  const moment = timeAt(scaleOf(field, view), view.offset + anchor)
  const { perMs } = clampView({ offset: 0, perMs: view.perMs * factor }, field)
  return clampView({ offset: xAt(scaleOf(field, { perMs }), moment) - anchor, perMs }, field)
}

/** The view that shows a span across the field, as nearly as the zoom's bounds allow. */
export function viewOfSpan(span: Span, field: TimeField): TimeView {
  const unit = { ...scaleOf(field, { perMs: 1 }), foldWidth: 0 }
  const live = xAt(unit, span.end) - xAt(unit, span.start)
  // The reader can start or end inside a fold. Count just the part taken by the selection.
  const gaps = scaleOf(field, { perMs: 0 })
  const room = field.width - (xAt(gaps, span.end) - xAt(gaps, span.start))
  const wanted = live > 0 && room > 0 ? room / live : MOST_PER_MS
  const { perMs } = clampView({ offset: 0, perMs: wanted }, field)
  return clampView({ offset: xAt(scaleOf(field, { perMs }), span.start), perMs }, field)
}

/** The moments a view shows across the field. */
export function shownSpan(view: TimeView, field: TimeField): Span {
  const scale = scaleOf(field, view)
  return { start: timeAt(scale, view.offset), end: timeAt(scale, view.offset + field.width) }
}

/** A part of a stretch drawn in a field, by the index of its stretch: a fold cuts one in two. */
export interface DrawnPart {
  index: number
  width: number
  x: number
}

/** The pieces of a stretch outside the folds, in order. */
function livePieces(start: number, end: number, folds: readonly Span[]): Span[] {
  const pieces: Span[] = []
  let from = start
  for (const fold of [...folds, { start: end, end }]) {
    if (fold.end <= from) continue
    const until = Math.min(end, fold.start)
    if (until > from) pieces.push({ start: from, end: until })
    from = Math.max(from, fold.end)
    if (from >= end) break
  }
  return pieces
}

/** A piece of time as the field shows it, cut to the field's ends, or nothing outside them. */
function partOn(field: TimeField, view: TimeView) {
  const scale = scaleOf(field, view)
  return (index: number, piece: Span): DrawnPart[] => {
    const x = Math.max(0, xAt(scale, piece.start) - view.offset)
    const stop = Math.min(field.width, xAt(scale, piece.end) - view.offset)
    return stop > x ? [{ index, width: stop - x, x }] : []
  }
}

/**
 * Each stretch's parts the field shows, cut where a fold stands and to the field's ends, in pixels
 * from the field's start. A part thinner than a pixel stays, and the keyboard reaches it; a lane
 * of states draws its pixel as a column of the look that took the most of it (`pixelColumns`).
 */
export function drawnParts(
  stretches: readonly { end: number | null; start: number }[],
  field: TimeField,
  view: TimeView,
  now: number,
): DrawnPart[] {
  const part = partOn(field, view)
  return [...stretches.entries()].flatMap(([index, stretch]) =>
    livePieces(stretch.start, endOf(stretch, now), field.folds).flatMap((piece) =>
      part(index, piece),
    ),
  )
}

/** One whole pixel of a lane that a part thinner than a pixel stands in, drawn as one look. */
export interface PixelColumn {
  /** The stretches with time in the column, by index, in the order they come. */
  indexes: number[]
  width: number
  /** The stretch whose look took the most of the column's time; on a tie, the earliest one's. */
  winner: number
  x: number
}

/** Time a column holds below this, in pixels, is none: what a sum of floating widths leaves. */
const NO_TIME = 1e-9

/**
 * The pixels of a field where a part thinner than a pixel stands, each shown as the look that took
 * the most of its time (`look` names a stretch's look). A thin part alone leaves which part gets
 * the pixel to where the parts happen to fall on it; a column says the same thing wherever they
 * fall. Time is read as width, which is time outside the folds, and a fold stands in no part, so a
 * column at a fold's edge or the field's weighs only the parts it holds. Every part with time in
 * the column counts, a part wider than a pixel by its share of it too; on a tie the look whose part
 * comes first wins, so a column never depends on the order looks are listed in.
 */
export function pixelColumns(
  parts: readonly DrawnPart[],
  look: (index: number) => string,
  width: number,
): PixelColumn[] {
  const thin = new Set<number>()
  for (const part of parts.filter((one) => one.width < 1))
    for (let x = Math.floor(part.x); x < part.x + part.width; x += 1) thin.add(x)
  const ordered = [...parts].sort((left, right) => left.x - right.x)
  return [...thin]
    .sort((left, right) => left - right)
    .flatMap((x) => {
      const end = Math.min(width, x + 1)
      const takes = new Map<string, { time: number; winner: number }>()
      const indexes: number[] = []
      for (const part of ordered) {
        const time = Math.min(end, part.x + part.width) - Math.max(x, part.x)
        if (time <= NO_TIME) continue
        if (!indexes.includes(part.index)) indexes.push(part.index)
        const had = takes.get(look(part.index))
        if (had) had.time += time
        else takes.set(look(part.index), { time, winner: part.index })
      }
      // Looks are met in the order their parts come, so on a tie the one met first stays.
      let best: { time: number; winner: number } | undefined
      for (const take of takes.values()) if (!best || take.time > best.time + NO_TIME) best = take
      return best ? [{ indexes, winner: best.winner, width: end - x, x }] : []
    })
}

/**
 * Each span of a card's strip as the field shows it: whole, through any fold it crosses or lies
 * in, since a card's state, its claim and its stretches with no work go on while no track works,
 * and a fold is the one place a stretch with no work stands. Cut only to the field's ends.
 */
export function stripParts(spans: readonly Span[], field: TimeField, view: TimeView) {
  const part = partOn(field, view)
  return [...spans.entries()].flatMap(([index, span]) => part(index, span))
}

/** A fold as the field shows it, by its place in the scale's folds. */
export interface DrawnFold extends Span {
  index: number
  width: number
  x: number
}

export function drawnFolds(field: TimeField, view: TimeView): DrawnFold[] {
  const scale = scaleOf(field, view)
  return field.folds.flatMap((fold, index) => {
    const x = xAt(scale, fold.start) - view.offset
    return x + field.foldWidth <= 0 || x >= field.width
      ? []
      : [{ ...fold, index, width: field.foldWidth, x }]
  })
}

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR
/** The steps the axis names moments at, the smallest that leaves each name its room. */
const TICK_STEPS = [
  ...[5, 10, 15, 30].map((seconds) => seconds * 1000),
  ...[1, 2, 5, 10, 15, 30].map((minutes) => minutes * MINUTE),
  ...[1, 2, 3, 6, 12, 24].map((hours) => hours * HOUR),
]

/** The room one name of the axis needs, in pixels, as a period chart's (`chartGeometry`). */
const TICK_ROOM = 72

/** A moment the axis could name, and where it stands in the field. */
export interface AxisTick {
  at: number
  x: number
}

/**
 * The moments the axis could name: round moments of the local day outside the folds, a step apart
 * that leaves each name its room. Which of them it does name, beside the folds' lengths, is
 * `placeLabels`'s to say, since only the drawn words know how wide each name is.
 */
export function axisTicks(field: TimeField, view: TimeView): AxisTick[] {
  const scale = scaleOf(field, view)
  const step = TICK_STEPS.find((size) => size * view.perMs >= TICK_ROOM) ?? DAY
  const shown = shownSpan(view, field)
  const midnight = new Date(shown.start)
  midnight.setHours(0, 0, 0, 0)
  const ticks: AxisTick[] = []
  let at = midnight.getTime() + Math.ceil((shown.start - midnight.getTime()) / step) * step
  while (at <= shown.end) {
    // At second resolution skip a whole night at once. Its exact edges are valid ticks.
    const gap = field.folds.find((fold) => at > fold.start && at < fold.end)
    if (gap) {
      at += Math.ceil((gap.end - at) / step) * step
      continue
    }
    const x = xAt(scale, at) - view.offset
    if (x >= 0 && x <= field.width) ticks.push({ at, x })
    at += step
  }
  return ticks
}

/**
 * A word the axis could write: a moment's name or a fold's length. The words of one `group` are
 * one thing said at more or less length, a fold's length or its bare mark, and at most one of
 * them is written.
 */
export interface AxisLabel {
  group: string
  key: string
  /** Which word is written first where two would touch: the lower rank. */
  rank: number
  /** How wide the word is drawn, in pixels. */
  width: number
  /** Where the word's middle stands in the field. */
  x: number
}

/** The room kept between two words on the axis, in pixels: a space of the page's grid. */
const LABEL_GAP = 8

/**
 * Where each word the axis writes starts in the field, by its key: each word in rank order, by
 * its middle where the field holds it whole and moved in from an end where it would hang past it,
 * the way `ChartTicks` places a name, written where it keeps `gap` from every word written
 * before it and left out where it does not. A word wider than the field is never written.
 */
export function placeLabels(
  labels: readonly AxisLabel[],
  width: number,
  gap = LABEL_GAP,
): Map<string, number> {
  const written = new Map<string, number>()
  const boxes: Span[] = []
  const groups = new Set<string>()
  const order = [...labels].sort((left, right) => left.rank - right.rank || left.x - right.x)
  for (const label of order) {
    if (groups.has(label.group) || label.width > width) continue
    const start = Math.min(Math.max(0, label.x - label.width / 2), width - label.width)
    const end = start + label.width
    if (boxes.some((box) => start < box.end + gap && end + gap > box.start)) continue
    boxes.push({ end, start })
    groups.add(label.group)
    written.set(label.key, start)
  }
  return written
}

/** How busy one column of the overview is: its share of the work the busiest column holds. */
export interface OverviewColumn {
  share: number
  width: number
  x: number
}

/**
 * The overview's columns, `step` pixels each across the scale outside its folds: how much of the
 * column's time the tracks worked, together, against the busiest column's.
 */
export function workColumns(
  tracks: readonly TimelineTrack[],
  scale: TimeScale,
  now: number,
  step = 4,
): OverviewColumn[] {
  const work = tracks.flatMap((track) => track.segments.filter((segment) => isWork(segment.state)))
  const total = scaleWidth(scale)
  const columns: { amount: number; width: number; x: number }[] = []
  for (let x = 0; x < total; x += step) {
    const from = timeAt(scale, x)
    const to = timeAt(scale, Math.min(total, x + step))
    const folded = scale.folds.some((fold) => from >= fold.start && to <= fold.end)
    if (folded) continue
    const amount = work.reduce(
      (sum, segment) =>
        sum + Math.max(0, Math.min(to, endOf(segment, now)) - Math.max(from, segment.start)),
      0,
    )
    columns.push({ amount, width: Math.min(step, total - x), x })
  }
  const most = Math.max(0, ...columns.map((column) => column.amount))
  return columns.map(({ amount, width, x }) => ({ share: most ? amount / most : 0, width, x }))
}

/**
 * Where an arrow key takes the keyboard along a track's stretches, by index: the next or the one
 * before, Home and End to the first and the last. Null for a key that moves nothing, and at an end.
 */
export function nextStretch(count: number, at: number, key: string): number | null {
  const to = { ArrowLeft: at - 1, ArrowRight: at + 1, End: count - 1, Home: 0 }[key]
  return to === undefined || to < 0 || to >= count || to === at ? null : to
}

/** Whether a stretch lies inside one fold, where nothing of it is drawn and no key stops on it. */
export const withinFold = (
  stretch: { end: number | null; start: number },
  folds: readonly Span[],
  now: number,
) => folds.some((fold) => stretch.start >= fold.start && endOf(stretch, now) <= fold.end)

/** The stretch nearest a moment, by index: the one that holds it, else the closest by its ends. */
export function stretchAt(
  stretches: readonly { end: number | null; start: number }[],
  at: number,
  now: number,
): number {
  let best = -1
  let distance = Infinity
  for (const [index, stretch] of stretches.entries()) {
    const end = endOf(stretch, now)
    const off = at < stretch.start ? stretch.start - at : Math.max(0, at - end)
    if (off < distance) [best, distance] = [index, off]
  }
  return best
}
