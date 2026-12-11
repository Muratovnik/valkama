/**
 * Where the keyboard goes next on the field.
 *
 * The field is one Tab stop; the arrows walk it. A drawing has no rows or
 * columns of its own — the layout packs chains of different lengths side by
 * side — so an arrow goes to the nearest target in its direction, measured from
 * centre to centre of each target's box, and a step sideways costs twice a step
 * ahead, so the walk keeps to the line it is on before it turns. Home and End go
 * to the first and the last target as the field is read: top to bottom, then
 * left to right.
 *
 * A target is one button with one action: a card, or one of the two in a
 * frame's header — fold or open on its left, and the goal itself across the
 * rest. The work under none has only the first: there is no goal to open.
 */

import type { PlacedFrame, PlacedNode } from '@/widgets/work-item-graph/utils/graphGeometry.ts'

import { NAVIGATION_KEYS } from '@/shared/lib/navigationKeys.ts'

export type GraphWalkKey = 'ArrowDown' | 'ArrowLeft' | 'ArrowRight' | 'ArrowUp' | 'End' | 'Home'

/** A box in the field's own space. */
export interface Box {
  height: number
  width: number
  x: number
  y: number
}

/** One button the keyboard can stand on, and the box it takes on the field. */
export interface WalkTarget extends Box {
  /** The frame it stands in, or the frame whose header it is. */
  frameId: string
  /** A card's `work_item_id`, or a header's `frameTarget` or `foldTarget`. */
  id: string
}

/** The width of a header's fold or open button: a pointer's target. */
const FOLD_TARGET_WIDTH = 44

/** The header button that folds or opens frame `frameId`. */
export const foldTarget = (frameId: string) => `frame:${frameId}:fold`
/** The header button that opens frame `frameId`'s goal. */
export const frameTarget = (frameId: string) => `frame:${frameId}`
/** The frame whose fold button `id` is, or null when it is no fold. */
export const foldOf = (id: string): string | null => /^frame:(.+):fold$/u.exec(id)?.[1] ?? null

const DIRECTIONS: Record<string, { x: number; y: number }> = {
  [NAVIGATION_KEYS.next]: { x: 0, y: 1 },
  [NAVIGATION_KEYS.left]: { x: -1, y: 0 },
  [NAVIGATION_KEYS.right]: { x: 1, y: 0 },
  [NAVIGATION_KEYS.previous]: { x: 0, y: -1 },
}

/** A sideways step weighs this many steps ahead. */
const SIDEWAYS = 2

export function isGraphWalkKey(key: string): key is GraphWalkKey {
  return key in DIRECTIONS || key === 'Home' || key === 'End'
}

/** A frame's header, as tall as the layout made it. */
export function headerBox(frame: PlacedFrame): Box {
  const { x, y, width, header } = frame
  return { x, y, width, height: header }
}

/**
 * Whether a frame's fold button is drawn and is a target. A frame with nothing
 * to unfold has none. Zoomed out to the overview a header is a band, and its
 * fold is hidden where the goal's own button stands beside it; a header with no
 * other button — the work under none — keeps it, or a field of that frame alone
 * would take no focus at all. The header's view reads this, so what is drawn and
 * what the keyboard can reach are one rule.
 */
export function foldIsTarget(
  frame: Pick<PlacedFrame, 'goal' | 'foldable'>,
  overview: boolean,
): boolean {
  return frame.foldable && (!overview || frame.goal === null)
}

/**
 * Every target on a laid-out field: its cards and the buttons of each frame's
 * header, the fold only where it is drawn (`foldIsTarget`). The arrows, the Tab
 * stop and the way in all read this one list and never stand on a button the
 * field does not show.
 */
export function walkTargets(
  graph: {
    frames: readonly PlacedFrame[]
    nodes: readonly PlacedNode[]
  },
  { overview = false }: { overview?: boolean } = {},
): WalkTarget[] {
  const cards = graph.nodes.map(({ work_item_id, frameId, x, y, width, height }) => ({
    id: work_item_id,
    frameId,
    x,
    y,
    width,
    height,
  }))
  const headers = graph.frames.flatMap((frame) => {
    const header = headerBox(frame)
    const fold = {
      ...header,
      id: foldTarget(frame.id),
      frameId: frame.id,
      width: FOLD_TARGET_WIDTH,
    }
    const folds = foldIsTarget(frame, overview) ? [fold] : []
    if (frame.goal === null) return folds
    const rest = header.width - FOLD_TARGET_WIDTH
    const open = { ...header, id: frameTarget(frame.id), frameId: frame.id }
    return [...folds, { ...open, x: header.x + FOLD_TARGET_WIDTH, width: rest }]
  })
  return [...headers, ...cards]
}

/**
 * What the camera brings into sight for a target. A goal's button is drawn across its
 * whole header, the fold standing on its start, so it is seen from the header's start:
 * its walk target begins after the fold only so the two are told apart.
 */
export function sightBox(target: WalkTarget): WalkTarget {
  return target.id === frameTarget(target.frameId)
    ? { ...target, x: target.x - FOLD_TARGET_WIDTH, width: target.width + FOLD_TARGET_WIDTH }
    : target
}

/** The field as it is read: top to bottom, then left to right. */
export function readingOrder(left: Box, right: Box): number {
  return left.y - right.y || left.x - right.x
}

/** The target a key moves to from `fromId`, or null when there is none that way. */
export function graphWalk(
  targets: readonly WalkTarget[],
  fromId: string,
  key: GraphWalkKey,
): string | null {
  if (key === NAVIGATION_KEYS.first || key === NAVIGATION_KEYS.last) {
    const ordered = [...targets].sort(readingOrder)
    return (key === NAVIGATION_KEYS.first ? ordered[0] : ordered.at(-1))?.id ?? null
  }
  const from = targets.find((target) => target.id === fromId)
  if (!from) return null
  const pair = headerPair(targets, from, key)
  if (pair) return pair
  const direction = DIRECTIONS[key]
  const start = nodeCentre(from)
  let best: { id: string; score: number } | null = null
  for (const target of targets) {
    if (target === from) continue
    const centre = nodeCentre(target)
    const dx = centre.x - start.x
    const dy = centre.y - start.y
    const ahead = dx * direction.x + dy * direction.y
    // Half a pixel of layout noise is not a step.
    if (ahead <= 0.5) continue
    const sideways = Math.abs(dx * direction.y) + Math.abs(dy * direction.x)
    const score = ahead + SIDEWAYS * sideways
    if (best === null || score < best.score) best = { id: target.id, score }
  }
  return best?.id ?? null
}

/**
 * Along a header, Right from the fold is the open button beside it and Left
 * from the open button is the fold: the two are one row. Measured from centres
 * a wide header's open button stands further off than the first card under the
 * fold, and the walk went down instead of along.
 */
function headerPair(
  targets: readonly WalkTarget[],
  from: WalkTarget,
  key: GraphWalkKey,
): string | null {
  const pairs: Partial<Record<GraphWalkKey, [string, string]>> = {
    ArrowRight: [foldTarget(from.frameId), frameTarget(from.frameId)],
    ArrowLeft: [frameTarget(from.frameId), foldTarget(from.frameId)],
  }
  const pair = pairs[key]
  if (!pair || from.id !== pair[0]) return null
  return targets.some((target) => target.id === pair[1]) ? pair[1] : null
}

/** The centre of a box, in the field's own space. */
export function nodeCentre(box: Box): { x: number; y: number } {
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
}
