/**
 * Where the lines of the task in hand leave the field, and the labels that stand there, as
 * Frisch and Dachselt's off-screen proxies do (DESIGN.md, the graph's lines).
 *
 * The task in hand is the one open in the side panel or the one the keyboard stands on. Each
 * task it is linked to by a drawn line whose far end lies wholly out of sight gets a label
 * where that line leaves the field for the last time on its way there: on the edge it crosses,
 * at the point it crosses, and kept whole inside the field. A line that never crosses the
 * sight, or whose far end shows, gets none. Labels that would stand closer to one another than
 * a finger's reach round each merge into one «+N», again and again until no two do.
 *
 * A route and an end are the layout's, in the field's own units, and the camera puts them on
 * the screen; everything else here is in pixels from the field's top left.
 */

import type { GraphLayout, RoutedEdge } from '@/widgets/work-item-graph/utils/graphLayout.ts'
import { endBox } from '@/widgets/work-item-graph/utils/graphLineReach.ts'
import type { FieldPoint } from '@/widgets/work-item-graph/utils/graphLineReach.ts'
import type { Box } from '@/widgets/work-item-graph/utils/graphWalk.ts'

/** The edge of the field a label stands on. */
export type EdgeSide = 'bottom' | 'left' | 'right' | 'top'

/** Where the camera stands: a point of the field at `p` is at `p * zoom + (x, y)` on the screen. */
export interface Camera {
  x: number
  y: number
  zoom: number
}

/** The field's size on the screen. */
export interface FieldSize {
  height: number
  width: number
  rightCovered?: boolean
}

/** One task the task in hand is linked to, and the line that leads to it. */
export interface TaskEnd {
  /** What the camera brings into sight for `end`: the card, or the frame's header. */
  box: Box
  /** The drawn end the line runs to: the far task's card or frame, or the frame it is folded into. */
  end: string
  /** The far task stands folded inside `end` rather than being it. */
  folded: boolean
  /** The far task. */
  id: string
  /** The line's route, from the task in hand to `end`. */
  route: readonly FieldPoint[]
}

/** Where a route leaves the sight: the edge it crosses, and the point it crosses at. */
export interface Leaving {
  side: EdgeSide
  x: number
  y: number
}

/** Where a label stands, and the box it takes. */
export interface LabelPlace {
  /** The crossing it was placed for, before it was held inside the field. */
  at: Leaving
  /** As wide as its words are estimated (`labelWidth`), so never narrower than it is drawn. */
  box: Box
  side: EdgeSide
  /** The middle of the label's side that faces the field's edge. */
  x: number
  y: number
}

/** One label: the far ends it stands for, one or, merged, several, and where it stands. */
export interface EdgeLabel<Member> {
  /** In the order the edge runs, clockwise from the top left. */
  members: Member[]
  place: LabelPlace
}

/** A far end that needs a label: where its line leaves the sight, and how wide its words are. */
export interface LeavingEnd<Member> {
  at: Leaving
  member: Member
  width: number
}

/** The sizes the labels are drawn and spaced at, in pixels. */
export const EDGE_LABEL = {
  /** A label's height: `--size-control-inline`, a line of content's action. */
  height: 28,
  /** How far a label stands in from the field's edge: its focus ring's width and offset. */
  inset: 4,
  /**
   * Two labels nearer than this merge. A finger's 44px target round a 28px label reaches 8px
   * past it on each side, so two labels this far apart keep their targets apart.
   */
  gap: 16,
} as const

/**
 * The tasks the task in hand is linked to by a drawn line, each once, with the line to it. A
 * line to a frame folded over linked work stands for every link it carries, so each task
 * folded there is an end of its own, on the same line.
 */
export function taskEnds(layout: GraphLayout | null, task: string | null): TaskEnd[] {
  if (!layout || task === null) return []
  const ends = new Map<string, TaskEnd>()
  for (const edge of layout.edges)
    for (const found of lineEnds(layout, edge, task))
      if (!ends.has(found.id)) ends.set(found.id, found)
  return [...ends.values()]
}

/** The far tasks one line leads to from the task in hand: none for a line that is not its. */
function lineEnds(layout: GraphLayout, edge: RoutedEdge, task: string): TaskEnd[] {
  const outward = edge.source === task
  if (!outward && edge.target !== task) return []
  const end = outward ? edge.target : edge.source
  const box = endBox(layout, end)
  if (!box) return []
  const route = outward ? edge.points : [...edge.points].reverse()
  return edge.links
    .map((link) => (link.from === task ? link.to : link.from))
    .filter((id) => id !== task)
    .map((id) => ({ box, end, folded: id !== end, id, route }))
}

const onScreen = (point: FieldPoint, camera: Camera): FieldPoint => ({
  x: point.x * camera.zoom + camera.x,
  y: point.y * camera.zoom + camera.y,
})

/** Whether any of a box of the field shows on the screen. */
export function inSight(box: Box, camera: Camera, size: FieldSize): boolean {
  const { x, y } = onScreen(box, camera)
  return (
    x + box.width * camera.zoom > 0 &&
    x < size.width &&
    y + box.height * camera.zoom > 0 &&
    y < size.height
  )
}

interface Rect {
  bottom: number
  left: number
  right: number
  top: number
}

/** The sides a run can leave through, in the order `exit` reads them. */
const SIDES: readonly EdgeSide[] = ['left', 'right', 'top', 'bottom']

/**
 * How far along the run from `start` to `end` it leaves `rect`, and through which side; the
 * side is null when the run ends inside. Null when no part of the run is inside (Liang–Barsky).
 */
function exit(
  start: FieldPoint,
  end: FieldPoint,
  rect: Rect,
): { along: number; side: EdgeSide | null } | null {
  const dx = end.x - start.x
  const dy = end.y - start.y
  const towards = [-dx, dx, -dy, dy]
  const room = [
    start.x - rect.left,
    rect.right - start.x,
    start.y - rect.top,
    rect.bottom - start.y,
  ]
  let enters = 0
  let leaves = 1
  let side: EdgeSide | null = null
  for (const [index, step] of towards.entries()) {
    if (step === 0) {
      if (room[index] < 0) return null
      continue
    }
    const along = room[index] / step
    if (step < 0) enters = Math.max(enters, along)
    else if (along < leaves) {
      leaves = along
      side = SIDES[index]
    }
  }
  return enters <= leaves ? { along: leaves, side } : null
}

/**
 * Where a route leaves the sight for the last time on its way to its far end, `inset` in from
 * the field's edges: the last of its runs that is in sight there, where it leaves. Null when
 * no run is in sight, or the route ends in sight. A drawer can cover the whole route;
 * where it does, project the nearest part of the route onto the field's right edge.
 */
export function leaving(
  route: readonly FieldPoint[],
  camera: Camera,
  size: FieldSize,
  inset: number,
): Leaving | null {
  const rect = { left: inset, top: inset, right: size.width - inset, bottom: size.height - inset }
  if (rect.right <= rect.left || rect.bottom <= rect.top) return null
  const points = route.map((point) => onScreen(point, camera))
  for (let index = points.length - 1; index > 0; index -= 1) {
    const start = points[index - 1]
    const end = points[index]
    const found = exit(start, end, rect)
    if (!found) continue
    if (found.side === null) return null
    return {
      side: found.side,
      x: start.x + (end.x - start.x) * found.along,
      y: start.y + (end.y - start.y) * found.along,
    }
  }
  let nearest = points[0]
  if (!size.rightCovered || !nearest) return null
  for (const point of points) {
    if (point.x <= rect.right) return null
    if (point.x < nearest.x) nearest = point
  }
  return { side: 'right', x: rect.right, y: nearest.y }
}

/** `value` held between `low` and `high`; `low` where the two cross, a field too small to hold it. */
const held = (value: number, low: number, high: number) => Math.max(low, Math.min(high, value))

/**
 * Where a label of `width` stands for a line that leaves at `at`: against the edge it crosses,
 * `inset` in from it, its middle on the crossing, moved along the edge only as far as keeps it
 * whole inside the field.
 */
export function placeLabel(
  at: Leaving,
  size: FieldSize,
  width: number,
  { height, inset }: { height: number; inset: number },
): LabelPlace {
  if (at.side === 'left' || at.side === 'right') {
    const y = held(at.y, inset + height / 2, size.height - inset - height / 2)
    const x = at.side === 'left' ? inset : size.width - inset
    const left = at.side === 'left' ? x : x - width
    return { at, side: at.side, x, y, box: { x: left, y: y - height / 2, width, height } }
  }
  const x = held(at.x, inset + width / 2, size.width - inset - width / 2)
  const y = at.side === 'top' ? inset : size.height - inset
  const top = at.side === 'top' ? y : y - height
  return { at, side: at.side, x, y, box: { x: x - width / 2, y: top, width, height } }
}

/** How far round the field's edge a label stands, clockwise from the top left corner. */
function around(place: LabelPlace, size: FieldSize): number {
  const { width, height } = size
  const before: Record<EdgeSide, number> = {
    top: place.x,
    right: width + place.y,
    bottom: 2 * width + height - place.x,
    left: 2 * width + 2 * height - place.y,
  }
  return before[place.side]
}

/** Whether two boxes stand closer than `gap` apart, along both axes at once. */
function near(left: Box, right: Box, gap: number): boolean {
  const across = Math.max(right.x - (left.x + left.width), left.x - (right.x + right.width))
  const down = Math.max(right.y - (left.y + left.height), left.y - (right.y + right.height))
  return across < gap && down < gap
}

/**
 * The labels for the far ends whose lines leave the sight, clockwise round the field from its
 * top left corner. Two labels next to each other round the edge, the last and the first
 * included, that stand nearer than `gap` merge into one, which stands where the middle one of
 * what it holds would and is `merged(count)` wide, until no two stand that near.
 */
export function edgeLabels<Member>(
  ends: readonly LeavingEnd<Member>[],
  size: FieldSize,
  rule: { gap: number; height: number; inset: number; merged: (count: number) => number },
): EdgeLabel<Member>[] {
  const placeOf = (group: readonly LeavingEnd<Member>[]) => {
    const middle = group[Math.floor((group.length - 1) / 2)]
    const width = group.length === 1 ? middle.width : rule.merged(group.length)
    return placeLabel(middle.at, size, width, rule)
  }
  let groups = ends.map((end) => [end])
  for (;;) {
    const placed = groups
      .map((group) => ({ group, place: placeOf(group) }))
      .sort((left, right) => around(left.place, size) - around(right.place, size))
    const count = placed.length
    const first = placed.findIndex(
      (each, index) =>
        count > 1 && near(each.place.box, placed[(index + 1) % count].place.box, rule.gap),
    )
    if (first === -1)
      return placed.map(({ group, place }) => ({ members: group.map((end) => end.member), place }))
    const next = (first + 1) % count
    const joined = [...placed[first].group, ...placed[next].group]
    groups = [
      ...placed.filter((_, index) => index !== first && index !== next).map(({ group }) => group),
      joined,
    ]
  }
}

/**
 * `place`, or the place along its edge nearest to it where it stands inside the field and clear
 * of every one of `others` by the gap that keeps labels apart; `place` when there is none. The
 * crossing it was placed for stays its own, so it can go back there. A spot is set the gap from
 * a label, and its sum can come out a rounding short of the gap (15.999999999999886 for 16), so
 * clear allows a thousandth of a pixel less.
 */
function clearOf(
  place: LabelPlace,
  others: readonly { place: LabelPlace }[],
  size: FieldSize,
): LabelPlace {
  const { gap } = EDGE_LABEL
  const clear = (candidate: LabelPlace) =>
    others.every((other) => !near(candidate.box, other.place.box, gap - 0.001))
  if (clear(place)) return place
  const along = place.side === 'top' || place.side === 'bottom'
  const half = (along ? place.box.width : place.box.height) / 2
  const spots = others.flatMap(({ place: { box } }) =>
    along
      ? [box.x - gap - half, box.x + box.width + gap + half]
      : [box.y - gap - half, box.y + box.height + gap + half],
  )
  const from = (candidate: LabelPlace) =>
    Math.abs(along ? candidate.x - place.x : candidate.y - place.y)
  const found = spots
    .map((spot) => ({
      ...placeLabel(
        { ...place.at, ...(along ? { x: spot } : { y: spot }) },
        size,
        place.box.width,
        EDGE_LABEL,
      ),
      at: place.at,
    }))
    .filter((candidate) => clear(candidate))
    .sort((left, right) => from(left) - from(right))
  return found[0] ?? place
}

/**
 * The labels to draw: `now`, those for the camera as it stands, then each of `before` that
 * `kept` names and `now` has not, placed again for the crossing it stood for, held inside the
 * field as it is now (`placeLabel`, at the sizes of `EDGE_LABEL`) and clear of the labels
 * drawn before it (`clearOf`). A label the focus or an open list is on stays while the camera's
 * move or a merge would take it away; where the field shrinks under it, it moves in only as
 * far as keeps it inside and clear, and where the field grows back, it stands where it stood.
 */
export function withKept<Label extends { key: string; place: LabelPlace }>(
  now: readonly Label[],
  before: readonly Label[],
  kept: ReadonlySet<string | null>,
  size: FieldSize,
): Label[] {
  const fresh = new Set(now.map((label) => label.key))
  const drawn = [...now]
  for (const label of before.filter((each) => kept.has(each.key) && !fresh.has(each.key))) {
    const held = placeLabel(label.place.at, size, label.place.box.width, EDGE_LABEL)
    drawn.push({ ...label, place: clearOf(held, drawn, size) })
  }
  return drawn
}

/**
 * How wide a label of these words is drawn, at most: its sides' room, its arrow and the gap
 * after it, and the words at 13px (`--font-chip`), each figure at its tabular width and every
 * other sign at the width of the widest capital, so a label is never wider than its estimate
 * says. A label's words are a task's number or «+N», one UTF-16 unit a sign.
 */
export function labelWidth(words: string): number {
  const figures = words.match(/\d/gu)?.length ?? 0
  return 2 * 8 + 12 + 4 + figures * 8.2 + (words.length - figures) * 12.4
}
