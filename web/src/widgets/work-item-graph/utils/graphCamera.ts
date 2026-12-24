/**
 * Where the field's camera goes, by cause. Every reader measures the boxes the
 * layout placed — a card, a frame, a frame's header — rather than a card size,
 * because a frame is as large as the work it holds.
 */
import { getBoundsofRects, getTransformForBounds, rendererPointToPoint } from '@vue-flow/core'
import type { Dimensions, ViewportTransform } from '@vue-flow/core'

import { FOUND_FRAME, NODE_HEIGHT } from '@/widgets/work-item-graph/utils/graphGeometry.ts'
import type { PlacedFrame, PlacedNode } from '@/widgets/work-item-graph/utils/graphGeometry.ts'
import { GRAPH_ZOOM_MIN, graphFitViewOptions } from '@/widgets/work-item-graph/utils/graphLayout.ts'
import type { GraphLayout } from '@/widgets/work-item-graph/utils/graphLayout.ts'
import {
  headerBox,
  nodeCentre,
  readingOrder,
  walkTargets,
} from '@/widgets/work-item-graph/utils/graphWalk.ts'
import type { Box, WalkTarget } from '@/widgets/work-item-graph/utils/graphWalk.ts'

const READABLE_ZOOM = 0.75

/** A padding the fit options state in pixels, as a number. */
const pixels = (value: string) => Number.parseFloat(value)

/**
 * The least the field stands where its section has the room: one row of cards at the size
 * the field opens to be read, with the air a framing keeps above and below that row.
 * `GraphField` publishes it as `--graph-field-floor`, the one place the stylesheet and the
 * browser specs read it, so a card or an air that changes here moves the floor with it.
 */
export const GRAPH_FIELD_FLOOR =
  NODE_HEIGHT * READABLE_ZOOM +
  pixels(graphFitViewOptions().padding.top) +
  pixels(graphFitViewOptions().padding.bottom)

/** The smallest box round `boxes`. */
function extent(boxes: readonly Box[]): {
  bottom: number
  left: number
  right: number
  top: number
} {
  let bounds = boxes[0]
  for (let i = 1; i < boxes.length; i += 1) bounds = getBoundsofRects(bounds, boxes[i])
  const { x, y, width, height } = bounds
  return {
    left: x,
    top: y,
    right: x + width,
    bottom: y + height,
  }
}

/** Everything drawn: the frames and the cards in them. */
const drawing = (graph: GraphLayout): Box[] => [...graph.frames, ...graph.nodes]

/**
 * The field's size, and on a phone-wide field the zoom its cards read at (`floor`,
 * `graphZoomFloor.ts`): no framing goes further out than that. A wide field has none.
 */
export interface GraphFieldSize extends Dimensions {
  floor?: number
}

const floorOf = (field: GraphFieldSize) => field.floor ?? GRAPH_ZOOM_MIN

/** The zoom the field is framed at to be read: reading size, or the floor where that is closer. */
const readingOf = (field: GraphFieldSize) => Math.max(READABLE_ZOOM, floorOf(field))

/**
 * The framing of `boxes`, going no further out than `floor`: by default `GRAPH_ZOOM_MIN`,
 * never the field's own limit, so a caller can tell whether a run fits at a zoom it reads
 * at. A framing held at the floor is centred on the run, as a fit is.
 */
function fitNodes(
  boxes: readonly Box[],
  dimensions: Dimensions,
  floor = GRAPH_ZOOM_MIN,
): ViewportTransform {
  const { left, top, right, bottom } = extent(boxes)
  const options = graphFitViewOptions()
  return getTransformForBounds(
    { x: left, y: top, width: right - left, height: bottom - top },
    dimensions.width,
    dimensions.height,
    floor,
    Math.max(options.maxZoom, floor),
    options.padding,
  )
}

/** A run of boxes from its first box as it is read, at the top-left at `zoom`. */
function startOf(boxes: readonly Box[], zoom: number): ViewportTransform {
  const { padding } = graphFitViewOptions()
  const [first] = [...boxes].sort(readingOrder)
  return {
    x: pixels(padding.left) - first.x * zoom,
    y: pixels(padding.top) - first.y * zoom,
    zoom,
  }
}

/**
 * «Fit whole graph», and with its zoom the farthest out the camera goes.
 *
 * Worked out from the drawing and the field alone. Vue Flow's own fit is held by the limit
 * in the flow's store, so with the limit set from the fit a field that grew could not be
 * fitted until the limit had moved, and the limit is this zoom: the one calculation serves
 * both and reads neither back. A drawing that needs a zoom below the field's limit,
 * even the absolute minimum on a desktop, is shown from its beginning at reading size,
 * as it is read, and the rest is a pan away. Null while there is nothing to frame.
 */
export function graphWholeView(
  graph: GraphLayout,
  field: GraphFieldSize,
): ViewportTransform | null {
  return graphFit(graph, field)?.viewport ?? null
}

export function graphFit(graph: GraphLayout, field: GraphFieldSize) {
  const boxes = drawing(graph)
  if (!boxes.length || !field.width || !field.height) return null
  // Measure before clamping: a clamped camera cannot tell a clipped drawing from an exact fit.
  const fit = fitNodes(boxes, field, 0)
  const partial = fit.zoom < floorOf(field)
  const viewport = partial ? keptOnDrawing(startOf(boxes, readingOf(field)), graph, field) : fit
  return { viewport, partial, smallText: viewport.zoom < readingOf(field) }
}

/** Place the chosen target at reading size and leave its start in view. */
export function graphReadableView(
  target: Box,
  field: GraphFieldSize,
  zoom: number,
): ViewportTransform {
  return startOf([target], Math.max(zoom, 1, floorOf(field)))
}

/** A branch of a chain the field is framed on: its drawn nodes, and the goal that heads it. */
export interface GraphBranchFrame {
  headId: string | null
  ids: ReadonlySet<string>
  /**
   * In a chain drawn in frames, the frame of the goal that heads it, or the band of found
   * work where its work stands when none of its cards is drawn: framed and entered then.
   */
  frameId?: string | null
}

/**
 * The branch the card chose as the field draws it: its cards, and in frames the frame of its
 * goal. Work filed under no goal of the chain stands in the band of found work, which stands
 * for the branch only while none of its cards is drawn, since it holds other work as well.
 * None while nothing of it is on the field.
 */
export function drawnBranch(
  branch: { head: string | null; members: readonly string[] },
  graph: Pick<GraphLayout, 'frames' | 'nodes'>,
): GraphBranchFrame | null {
  const wanted = new Set(branch.head === null ? branch.members : [branch.head, ...branch.members])
  const ids = new Set(graph.nodes.map((node) => node.work_item_id).filter((id) => wanted.has(id)))
  const framed = new Set(graph.frames.map((frame) => frame.id))
  const head = branch.head !== null && framed.has(branch.head) ? branch.head : null
  const band = !ids.size && branch.head === null && framed.has(FOUND_FRAME)
  const frameId = head ?? (band ? FOUND_FRAME : null)
  return ids.size || frameId ? { headId: branch.head, ids, frameId } : null
}

interface AnchorOptions {
  branch?: GraphBranchFrame | null
  rootId?: string | null
  selectedId?: string | null
}

/**
 * The work of the branch the card chose, as the field reads it: top to bottom,
 * then left to right. Its goal is lit with it but drawn wherever its own chain
 * puts it, often far from its work, so it is framed only when nothing else of
 * the branch is drawn.
 */
function branchWork(graph: GraphLayout, options: AnchorOptions): PlacedNode[] {
  const branch = options.branch
  if (!branch) return []
  const drawn = graph.nodes.filter((node) => branch.ids.has(node.work_item_id)).sort(readingOrder)
  const work = drawn.filter((node) => node.work_item_id !== branch.headId)
  return work.length ? work : drawn
}

/** The frame the branch is drawn in: its goal's or stage's, holding its work, or found work's. */
function branchFrame(graph: GraphLayout, options: AnchorOptions): PlacedFrame | undefined {
  const id = options.branch?.frameId
  return id ? graph.frames.find((frame) => frame.id === id) : undefined
}

/**
 * The frame that holds the branch where the field draws none of its cards: a stage
 * folded over its work, say. Its header is then what there is of the branch to see.
 */
function branchHolder(graph: GraphLayout, options: AnchorOptions): PlacedFrame | undefined {
  return branchWork(graph, options).length ? undefined : branchFrame(graph, options)
}

/** The header button the keyboard enters a frame on: its goal's, else its fold. */
function headerTarget(frame: PlacedFrame, overview = false): WalkTarget | undefined {
  return walkTargets({ frames: [frame], nodes: [] }, { overview }).at(-1)
}

/** The keyboard's target for a card. */
const cardTarget = (node: PlacedNode): WalkTarget => ({
  id: node.work_item_id,
  frameId: node.frameId,
  x: node.x,
  y: node.y,
  width: node.width,
  height: node.height,
})

/**
 * What the operator asked to see, as a target: the open card's item where the branch the card
 * chose holds it, else that branch's first work, or the header of the frame folded over it, then the open card's item, then a
 * chain's root — each its card, or its frame's header where the field draws it as a
 * frame, as a chain drawn in frames draws its root. Focus takes it when the field
 * arrives where it was asked to (`graphAnchor` reads where the camera stands instead,
 * which a camera still moving there does not yet say). None when nothing was asked for.
 */
export function graphChosen(
  graph: GraphLayout,
  options: AnchorOptions = {},
  overview = false,
): WalkTarget | undefined {
  const holder = branchHolder(graph, options)
  if (holder) return headerTarget(holder, overview)
  const work = branchWork(graph, options)
  const head = work.find((node) => node.work_item_id === options.selectedId) ?? work[0]
  if (head) return cardTarget(head)
  for (const id of [options.selectedId, options.rootId]) {
    const card = graph.nodes.find((node) => node.work_item_id === id)
    if (card) return cardTarget(card)
    const frame = graph.frames.find((entry) => entry.id === id)
    if (frame) return headerTarget(frame, overview)
  }
  return undefined
}

/**
 * The target a field is placed around, and the one the keyboard enters it on:
 * the first work of the branch the card chose, or the header of the frame
 * folded over it, then the open card's item,
 * then — for a chain — the root the chain grew from, so a reload or a link
 * lands on the same place the card's «Show on graph» does; else the field's
 * first target as it is read, a frame's header or a card.
 *
 * Given where the camera stands (`sight`), the keyboard enters where the
 * operator is looking: that card when it is in sight, else the first target in
 * sight as the field is read, one wholly in sight before one the field's edge
 * cuts, since a press centres a cut one and the camera would leave where the
 * operator put it; only with nothing in sight does it fall back to the card or
 * the field's first target, which a press then brings into view.
 * In the overview it reads the targets the overview draws (`walkTargets`).
 */
export function graphAnchor(
  graph: GraphLayout,
  options: AnchorOptions = {},
  sight: { camera: ViewportTransform; dimensions: Dimensions; overview?: boolean } | null = null,
): WalkTarget | undefined {
  const chosen = graphChosen(graph, options, sight?.overview)
  const targets = walkTargets(graph, { overview: sight?.overview }).sort(readingOrder)
  if (sight) {
    const inSight = (target: WalkTarget) => seen(target, sight.camera, sight.dimensions)
    const looked =
      chosen && inSight(chosen)
        ? chosen
        : (targets.find((target) => whole(target, sight.camera, sight.dimensions)) ??
          targets.find((target) => inSight(target)))
    if (looked) return looked
  }
  return chosen ?? targets[0]
}

/**
 * A run of boxes from its beginning: the whole of it when that reads at its
 * size, otherwise its first box at the top-left at reading size, the rest
 * running on to the right and below.
 */
function beginningView(boxes: readonly Box[], field: GraphFieldSize): ViewportTransform {
  const whole = fitNodes(boxes, field)
  return whole.zoom >= readingOf(field) ? whole : startOf(boxes, readingOf(field))
}

/**
 * One axis of a framing kept on the drawing: where the drawing is wider than
 * the field, no edge of the field is left empty past the drawing's own edge;
 * where it fits, it starts at the field's start, as it is read.
 */
function onDrawing(
  position: number,
  zoom: number,
  span: { end: number; start: number },
  field: { gapEnd: number; gapStart: number; size: number },
): number {
  const start = field.gapStart - span.start * zoom
  if ((span.end - span.start) * zoom <= field.size - field.gapStart - field.gapEnd) return start
  const end = field.size - field.gapEnd - span.end * zoom
  return Math.min(start, Math.max(end, position))
}

/**
 * A framing narrower than the whole field, moved so the drawing fills the
 * field: centred on an anchor near the drawing's edge, it would show empty
 * ground on that side while the drawing runs off the other. The move is never
 * more than that empty ground, so the anchor stays in sight.
 */
function keptOnDrawing(
  camera: ViewportTransform,
  graph: GraphLayout,
  dimensions: Dimensions,
): ViewportTransform {
  const { padding } = graphFitViewOptions()
  const { left, top, right, bottom } = extent(drawing(graph))
  return {
    x: onDrawing(
      camera.x,
      camera.zoom,
      { start: left, end: right },
      {
        gapStart: pixels(padding.left),
        gapEnd: pixels(padding.right),
        size: dimensions.width,
      },
    ),
    y: onDrawing(
      camera.y,
      camera.zoom,
      { start: top, end: bottom },
      {
        gapStart: pixels(padding.top),
        gapEnd: pixels(padding.bottom),
        size: dimensions.height,
      },
    ),
    zoom: camera.zoom,
  }
}

/** Whether a target stands for open work: an open card, or a header of a frame holding some. */
function holdsOpenWork(graph: GraphLayout): (target: WalkTarget) => boolean {
  const cards = new Map(graph.nodes.map((node) => [node.work_item_id, node]))
  const frames = new Map(graph.frames.map((frame) => [frame.id, frame]))
  return (target) => {
    const card = cards.get(target.id)
    if (card) return card.open
    const frame = frames.get(target.frameId)
    return frame !== undefined && frame.progress.total > frame.progress.done
  }
}

/**
 * The field from its beginning, as it is read. Frames are placed by their
 * size, not by what they hold, so the field can begin with finished frames
 * folded to their headers; when that first screen holds no open work, the
 * field begins at its first open work instead, the finished frames before it
 * a pan away.
 */
function openingView(graph: GraphLayout, dimensions: GraphFieldSize): ViewportTransform {
  const targets = walkTargets(graph)
  const start = keptOnDrawing(beginningView(targets, dimensions), graph, dimensions)
  const open = targets.filter(holdsOpenWork(graph))
  return open.length === 0 || open.some((target) => seen(target, start, dimensions))
    ? start
    : keptOnDrawing(beginningView(open, dimensions), graph, dimensions)
}

/**
 * Where the camera starts: the branch the card chose — its frame from the header, open
 * or folded over its work, or without one its work from its beginning; else
 * the whole field when it reads at that size and no card is open; else the
 * open card's item or the chain's root with its direct links; else the field
 * from its beginning, its first target at the top-left. Every framing but the
 * whole one is kept on the drawing (`keptOnDrawing`).
 */
export function graphCameraView(
  graph: GraphLayout,
  dimensions: GraphFieldSize,
  options: AnchorOptions = {},
): ViewportTransform | null {
  if (!drawing(graph).length || !dimensions.width || !dimensions.height) return null
  const frame = branchFrame(graph, options)
  const held = frame ? [frame] : branchWork(graph, options)
  if (held.length) return keptOnDrawing(beginningView(held, dimensions), graph, dimensions)
  const whole = fitNodes(drawing(graph), dimensions)
  const selected = graph.nodes.some((node) => node.work_item_id === options.selectedId)
  if (!selected && whole.zoom >= readingOf(dimensions)) return whole
  const anchor = graphAnchor(graph, options)
  if (!anchor || (!selected && anchor.id !== options.rootId)) return openingView(graph, dimensions)

  const contextIds = new Set([anchor.id])
  for (const edge of graph.edges) {
    if (edge.source === anchor.id) contextIds.add(edge.target)
    if (edge.target === anchor.id) contextIds.add(edge.source)
  }
  const boxes = [
    ...graph.nodes.filter((node) => contextIds.has(node.work_item_id)),
    ...graph.frames.filter((frame) => contextIds.has(frame.id)).map((frame) => headerBox(frame)),
  ]
  const context = fitNodes(boxes, dimensions)
  const framed =
    context.zoom >= readingOf(dimensions)
      ? context
      : fitNodes([anchor], dimensions, floorOf(dimensions))
  return keptOnDrawing(framed, graph, dimensions)
}

/**
 * Why the field might move its camera now.
 *
 * - `open`: a different scope opened — another project, chain or branch — or
 *   the field is drawn for the first time.
 * - `narrowed`: the queue, the search or a switch changed what is drawn.
 * - `resized`: the field's box changed size under a drawing.
 * - `refresh`: the same field arrived again with new data.
 * - `toggled`: the operator folded or opened a frame.
 */
export type GraphCameraCause = 'narrowed' | 'open' | 'refresh' | 'resized' | 'toggled'

/** A frame whose header is held where it stood on the screen while it folds or opens. */
export interface HeldFrame {
  frameId: string
  /** Where its header's top-left corner stood on the screen. */
  screen: { x: number; y: number }
  /** The zoom it opens at, when its fold took the operator's (`zoomGivenBack`). */
  zoom?: number
}

/** The operator's zoom a frame's fold raised the camera from, and where the fold left it. */
export interface TakenZoom {
  camera: ViewportTransform
  frameId: string
  zoom: number
}

/** What a frame's fold or opening took of the operator's zoom: something only when it raised it. */
export function zoomTaken(
  frameId: string,
  before: ViewportTransform,
  after: ViewportTransform,
): TakenZoom | null {
  return after.zoom > before.zoom ? { frameId, zoom: before.zoom, camera: after } : null
}

/**
 * The zoom a frame opens at when its fold took the operator's: the zoom taken, while the
 * camera stands where the fold left it. Once the operator has zoomed or panned, or another
 * frame folded, the zoom is the one the camera has, and nothing is given back.
 */
export function zoomGivenBack(
  taken: TakenZoom | null,
  frameId: string,
  camera: ViewportTransform,
): number | undefined {
  if (taken?.frameId !== frameId) return undefined
  return sameCamera(camera, taken.camera, 1e-3) ? taken.zoom : undefined
}

/** Whether two cameras stand in the same place, to half a screen pixel and the caller's zoom tolerance. */
export function sameCamera(
  camera: ViewportTransform,
  reference: ViewportTransform,
  zoomTolerance: number,
): boolean {
  return (
    Math.abs(camera.x - reference.x) < 0.5 &&
    Math.abs(camera.y - reference.y) < 0.5 &&
    Math.abs(camera.zoom - reference.zoom) < zoomTolerance
  )
}

/** Where on the screen a frame's header stands at a camera; null when it is not drawn. */
export function headerOnScreen(
  graph: GraphLayout,
  frameId: string,
  camera: ViewportTransform,
): { x: number; y: number } | null {
  const frame = graph.frames.find((entry) => entry.id === frameId)
  return frame ? rendererPointToPoint(frame, camera) : null
}

/** Whether all of a box stands inside the field at this camera. */
function whole(box: Box, camera: ViewportTransform, dimensions: Dimensions): boolean {
  const { x, y } = rendererPointToPoint(box, camera)
  return (
    x >= 0 &&
    y >= 0 &&
    x + box.width * camera.zoom <= dimensions.width &&
    y + box.height * camera.zoom <= dimensions.height
  )
}

/** Whether a box's centre stands inside the field at this camera. */
function seen(box: Box, camera: ViewportTransform, dimensions: Dimensions): boolean {
  const centre = nodeCentre(box)
  const { x, y } = rendererPointToPoint(centre, camera)
  return x >= 0 && y >= 0 && x <= dimensions.width && y <= dimensions.height
}

/**
 * The camera at the same zoom, moved onto the drawing: the whole of it centred
 * when it fits at this zoom, else centred on its first target as it is read.
 */
function panOnto(
  graph: GraphLayout,
  camera: ViewportTransform,
  dimensions: Dimensions,
): ViewportTransform {
  const { padding } = graphFitViewOptions()
  const { left, top, right, bottom } = extent(drawing(graph))
  const fits =
    (right - left) * camera.zoom <=
      dimensions.width - pixels(padding.left) - pixels(padding.right) &&
    (bottom - top) * camera.zoom <= dimensions.height - pixels(padding.top) - pixels(padding.bottom)
  // A card before a header: a header is as wide as its frame, so centring on
  // it can leave the frame's first card cut at the field's edge.
  const [first] = [...(graph.nodes.length ? graph.nodes : walkTargets(graph))].sort(readingOrder)
  const centre = fits ? { x: (left + right) / 2, y: (top + bottom) / 2 } : nodeCentre(first)
  return {
    x: dimensions.width / 2 - centre.x * camera.zoom,
    y: dimensions.height / 2 - centre.y * camera.zoom,
    zoom: camera.zoom,
  }
}

/**
 * A camera moved, along each axis the drawing fits at its zoom, only as far as brings
 * the whole drawing into the field: a header held where it stood would otherwise leave
 * a frame beside it cut at the field's edge, when the fold shrank the drawing.
 */
function keptWhole(
  camera: ViewportTransform,
  graph: GraphLayout,
  dimensions: Dimensions,
): ViewportTransform {
  const { padding } = graphFitViewOptions()
  const { left, top, right, bottom } = extent(drawing(graph))
  const axis = (offset: number, [start, end]: number[], size: number, gaps: string[]) => {
    const span = (end - start) * camera.zoom
    if (span > size) return offset
    const [startGap, endGap] = gaps.map((gap) => pixels(gap))
    // Keep the usual gaps when they fit. In a tight field, keep the drawing itself in sight.
    const [before, after] = span + startGap + endGap <= size ? [startGap, endGap] : [0, 0]
    return Math.max(
      before - start * camera.zoom,
      Math.min(size - after - end * camera.zoom, offset),
    )
  }
  return {
    x: axis(camera.x, [left, right], dimensions.width, [padding.left, padding.right]),
    y: axis(camera.y, [top, bottom], dimensions.height, [padding.top, padding.bottom]),
    zoom: camera.zoom,
  }
}

/**
 * Where the camera goes, or null to leave it where the operator put it.
 *
 * The camera is the operator's. The field places it when a scope opens, by
 * the opening frame (`graphCameraView`); a refresh never moves it; a frame the
 * operator folded or opened keeps its header where it stood on the screen, so
 * what was pressed does not move from under the hand, at the same zoom — save as
 * far as brings a drawing that fits at that zoom whole into the field
 * (`keptWhole`); and a new queue, search or switch — or a field that changed
 * size — moves it only when not one drawn box is left in sight, and then only
 * across, at the zoom the operator chose. The explicit «Fit whole graph» is the
 * one way to change the zoom besides the operator's own and two more: a camera the
 * new drawing or the new size leaves past the whole view (`graphWholeView`) comes
 * up to it, with a pressed header held as above, since the camera does not stand
 * further out than that; and a frame whose fold took the operator's zoom that way
 * gives it back as it opens again (`held.zoom`, `zoomGivenBack`), its header held as
 * above. A refresh leaves even the first where it is, until the operator next moves.
 */
export function graphCameraMove(
  cause: GraphCameraCause,
  graph: GraphLayout,
  field: { camera: ViewportTransform; dimensions: GraphFieldSize; held?: HeldFrame | null },
  options: AnchorOptions = {},
): ViewportTransform | null {
  const { camera, dimensions } = field
  const whole = graphWholeView(graph, dimensions)
  if (!whole) return null
  if (cause === 'open') return graphCameraView(graph, dimensions, options)
  if (cause === 'refresh') return null
  const past = camera.zoom < whole.zoom
  if (cause === 'toggled' && field.held) {
    const zoom = Math.max(field.held.zoom ?? camera.zoom, whole.zoom)
    const now = headerOnScreen(graph, field.held.frameId, { ...camera, zoom })
    if (!now) return past ? whole : null
    const held = {
      x: camera.x + field.held.screen.x - now.x,
      y: camera.y + field.held.screen.y - now.y,
      zoom,
    }
    return keptWhole(held, graph, dimensions)
  }
  if (past) return whole
  // A frame's own centre can be empty ground, and its fold button alone at the
  // field's edge shows nothing of it; what the operator sees is a header as a
  // whole or a card, so those are what count as in sight.
  const sights = [...graph.frames.map((frame) => headerBox(frame)), ...graph.nodes]
  return sights.some((box) => seen(box, camera, dimensions))
    ? null
    : panOnto(graph, camera, dimensions)
}
