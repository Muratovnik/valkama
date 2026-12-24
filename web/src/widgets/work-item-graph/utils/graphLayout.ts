/**
 * What the graph view needs to draw a space: the geometry, the edge shape, the
 * zoom bounds, and which items are in scope.
 *
 * ELK computes the geometry; this adapter preserves the planning model and
 * passes its orthogonal routes to Vue Flow.
 */

import type { ElkNode, ElkPoint } from 'elkjs/lib/elk-api'

import { frameProjection } from '@/widgets/work-item-graph/utils/graphFrames.ts'
import type { FrameProjectionInput } from '@/widgets/work-item-graph/utils/graphFrames.ts'
import {
  drawnEnds,
  MARGIN,
  NO_PARENT_FRAME,
  NODE_HEIGHT,
  NODE_WIDTH,
  rowOrder,
} from '@/widgets/work-item-graph/utils/graphGeometry.ts'
import type { PlacedFrame, PlacedNode } from '@/widgets/work-item-graph/utils/graphGeometry.ts'
import { layoutFrames } from '@/widgets/work-item-graph/utils/graphLayoutTree.ts'

import { WORK_ITEM_TREE } from '@/entities/work-item/utils/workTree.ts'

import { workableIds } from '@/shared/api/planningModel.ts'
import type { PlanningEdge, WorkItemBrief } from '@/shared/api/planningModel.ts'

/** The slice of the read model a graph draws: items and the links between them. */
export interface GraphSource {
  edges: PlanningEdge[]
  nodes: WorkItemBrief[]
}

/** A link behind a drawn line, as it is stored. */
export type DrawnLink = Pick<PlanningEdge, 'from' | 'kind' | 'to'>

/**
 * One drawn line. Its ends are what is drawn — a card, or the frame a link's
 * end stands for — so several links between one pair of drawn ends are one line,
 * and it keeps the links it stands for.
 */
export interface RoutedEdge {
  id: string
  /** `blocks` when any link behind it blocks. */
  kind: PlanningEdge['kind']
  /** The links it stands for, as they are stored. */
  links: readonly DrawnLink[]
  points: ElkPoint[]
  /**
   * The drawn ends: a card's id or a frame's id, the way `drawnEnds` runs — a
   * discovery from the work it was found in, against its stored order.
   */
  source: string
  target: string
}

export interface GraphLayout {
  edges: RoutedEdge[]
  frames: PlacedFrame[]
  height: number
  nodes: PlacedNode[]
  width: number
}

/** What lays a graph out: ELK itself, or the worker a graph field keeps. */
export type GraphLayoutEngine = { layout: (graph: ElkNode) => Promise<ElkNode> }

/**
 * How far out a framing can ever go, so wide spaces fit without clipping. The operator's
 * own limit is the field's whole view (`graphWholeView`), which stands above this.
 */
export const GRAPH_ZOOM_MIN = 0.01
export const GRAPH_ZOOM_MAX = 1.45

/** Vue Flow's built-in edge and marker contract for every dependency wire. */
export const GRAPH_EDGE_TYPE = 'routed' as const
export const GRAPH_EDGE_MARKER_SIZE = 14

export interface GraphFlowEdge {
  class: string[]
  data: { kind: PlanningEdge['kind']; points: ElkPoint[] }
  focusable: false
  id: string
  markerEnd: {
    color: string
    height: number
    type: 'arrowclosed'
    width: number
  }
  selectable: false
  source: string
  sourceHandle: 'source'
  sourcePosition: 'right'
  target: string
  targetHandle: 'target'
  targetPosition: 'left'
  type: typeof GRAPH_EDGE_TYPE
}

/** Options consumed by the Vue Flow camera after nodes are mounted. */
export interface GraphFitViewOptions {
  maxZoom: number
  padding: { bottom: `${number}px`; left: `${number}px`; right: `${number}px`; top: `${number}px` }
}

/**
 * The air a framing leaves round the work. The key and the camera controls
 * stand in strips of their own above and below the flow, so a framing has no
 * chrome to keep clear: the whole flow is field.
 */
export const FRAME_GAP = 16

/**
 * The air above the first row: as much as the layout leaves between two frames, the air a
 * fold's target reaches up into from its header. At the frame gap a finger's 44px target on
 * the first row stood cut to 35 by the field's top edge.
 */
const FIRST_ROW_AIR = 36

export function graphFitViewOptions(): GraphFitViewOptions {
  return {
    padding: {
      top: `${FIRST_ROW_AIR}px`,
      bottom: `${FRAME_GAP}px`,
      left: `${FRAME_GAP * 2}px`,
      right: `${FRAME_GAP * 2}px`,
    },
    maxZoom: 1,
  }
}

/**
 * Convert one routed dependency into a Vue Flow edge descriptor.
 * The source and target are the routed edge's drawn ends and are never swapped
 * here for layout convenience: Vue Flow keeps native handles while the edge
 * renders the layout engine's bend points.
 */
export function flowEdge(
  edge: RoutedEdge,
  options: { markerColor: string; lit?: boolean; recessed?: boolean },
): GraphFlowEdge {
  const lit = options.lit ?? false
  const recessed = options.recessed ?? false
  return {
    id: edge.id,
    source: edge.source,
    target: edge.target,
    sourceHandle: 'source',
    targetHandle: 'target',
    type: GRAPH_EDGE_TYPE,
    sourcePosition: 'right',
    targetPosition: 'left',
    markerEnd: {
      type: 'arrowclosed',
      width: GRAPH_EDGE_MARKER_SIZE,
      height: GRAPH_EDGE_MARKER_SIZE,
      color: options.markerColor,
    },
    selectable: false,
    focusable: false,
    class: ['graph-edge', edge.kind, ...(lit ? ['lit'] : []), ...(recessed ? ['recessed'] : [])],
    data: { kind: edge.kind, points: edge.points },
  }
}

/**
 * Which slice of the space the graph draws. `chain` is one chain of work: its
 * root (in `scopeRootId`) and the members the chain endpoint named, nothing else.
 */
export interface GraphScope {
  kind: 'all' | 'chain' | 'none' | 'tree'
  scopeRootId: string | null
  /**
   * What the operator folded and a filter let through, read only in the
   * whole space, which stands in frames.
   */
  frames?: Pick<FrameProjectionInput, 'choices' | 'shown'>
  /** The chain's member ids; read only in chain scope. */
  members?: readonly string[]
}

const WHOLE_SPACE: GraphScope = { kind: 'all', scopeRootId: null }

function inScope(node: WorkItemBrief, scope: GraphScope): boolean {
  if (scope.kind === 'tree') return node.parent_id === scope.scopeRootId
  if (scope.kind === 'none') return node.parent_id === null
  return true
}

/**
 * The part of a chain the graph draws: its root, its open members, and every
 * member that is the parent of another member — the goals the chain's work was
 * filed under — so an origin goal stays on the field even once it and all of
 * its work closed. Closed work is most of a chain that has run for a while —
 * four in five, in one that started this — and laying it all out cost seconds
 * and drew a field too small to read, so it is drawn only when asked for. The
 * root and the goals are drawn whatever their state: they are the chain's
 * shape, and without them the open work has nothing to stand on.
 */
function chainNodes(source: GraphSource, scope: GraphScope, showDone: boolean): WorkItemBrief[] {
  const chain = new Set([scope.scopeRootId, ...(scope.members ?? [])])
  const members = source.nodes.filter((node) => chain.has(node.work_item_id))
  if (showDone) return members
  // Every in-chain ancestor of open work is some member's parent, so this one
  // set also keeps the goals open work is filed under, however deep.
  const parents = new Set(members.map((node) => node.parent_id))
  return members.filter(
    (node) =>
      node.work_item_id === scope.scopeRootId || node.open || parents.has(node.work_item_id),
  )
}

/**
 * The items the graph draws. A goal or a stage is not work: it becomes the frame
 * round its children, never a node, as the tree of work reads one. Items in a
 * terminal state are archaeology and hidden unless asked for; in a healthy space
 * they outnumber open work. Terminal is asked of the workflow rather than
 * matched against a state named "done", so a renamed or a second closing state
 * still counts.
 *
 * A chain is the exception to the container rule: its root and its goals are
 * the shape of the chain, so they count as nodes — see `chainNodes`. A chain
 * whose root holds work is drawn in frames (`graphFrames`) and only counted
 * here; a chain grown from a task is drawn flat from these nodes.
 */
export function workNodes(
  source: GraphSource,
  showDone: boolean,
  scope: GraphScope = WHOLE_SPACE,
): WorkItemBrief[] {
  return scope.kind === 'chain'
    ? chainNodes(source, scope, showDone)
    : source.nodes.filter(
        (node) =>
          !WORK_ITEM_TREE.isContainer(node) &&
          (showDone || WORK_ITEM_TREE.isOpen(node)) &&
          inScope(node, scope),
      )
}

/**
 * How many finished items the "show done" control is currently hiding.
 *
 * Counted as what showing them would add rather than as the closed items in
 * scope: a chain draws a closed root or parent either way, and a count that
 * included those would promise nodes the control never adds.
 */
export function doneCount(source: GraphSource, scope: GraphScope = WHOLE_SPACE): number {
  return workNodes(source, true, scope).length - workNodes(source, false, scope).length
}

/**
 * ELK owns ranking, cycle handling, component packing and obstacle routing.
 *
 * The whole space is drawn as frames round its goals (`graphFrames`,
 * `graphLayoutTree`); a chain keeps its flat drawing, its root and goals as
 * nodes, because its progress is the card's map and not the field's.
 */
export async function layout(
  source: GraphSource,
  engine: GraphLayoutEngine,
  showDone = false,
  scope: GraphScope = WHOLE_SPACE,
): Promise<GraphLayout> {
  if (scope.kind === 'all') {
    const projection = frameProjection({
      items: source.nodes,
      links: source.edges,
      showDone,
      ...scope.frames,
    })
    return layoutFrames(projection, engine)
  }
  const nodes = workNodes(source, showDone, scope).sort(rowOrder)
  const present = new Set(nodes.map((node) => node.work_item_id))
  const visible = source.edges
    .filter((edge) => edge.kind !== 'parent' && present.has(edge.from) && present.has(edge.to))
    .map((link) => ({ id: edgeKey(link), link, ...drawnEnds(link) }))
    .sort((left, right) => left.id.localeCompare(right.id))
  if (!nodes.length) {
    return { nodes: [], frames: [], edges: [], width: MARGIN * 2, height: MARGIN * 2 }
  }
  const graph: ElkNode = {
    id: 'work-graph',
    layoutOptions: {
      'elk.algorithm': 'layered',
      'elk.direction': 'RIGHT',
      'elk.edgeRouting': 'ORTHOGONAL',
      'elk.padding': `[top=${MARGIN},left=${MARGIN},bottom=${MARGIN},right=${MARGIN}]`,
      'elk.spacing.nodeNode': '36',
      'elk.spacing.componentComponent': '48',
      'elk.layered.spacing.nodeNodeBetweenLayers': '64',
      'elk.layered.spacing.edgeNodeBetweenLayers': '20',
      'elk.spacing.edgeNode': '20',
      'elk.spacing.edgeEdge': '12',
      'elk.aspectRatio': '1.7',
      'elk.separateConnectedComponents': 'true',
      'elk.layered.considerModelOrder.strategy': 'NODES_AND_EDGES',
    },
    children: nodes.map((node) => ({
      id: node.work_item_id,
      width: NODE_WIDTH,
      height: NODE_HEIGHT,
      layoutOptions: { 'elk.portConstraints': 'FIXED_SIDE' },
      ports: visible.flatMap((edge) => [
        ...(edge.source === node.work_item_id
          ? [{ id: `${edge.id}:out`, layoutOptions: { 'elk.port.side': 'EAST' } }]
          : []),
        ...(edge.target === node.work_item_id
          ? [{ id: `${edge.id}:in`, layoutOptions: { 'elk.port.side': 'WEST' } }]
          : []),
      ]),
    })),
    edges: visible.map((edge) => ({
      id: edge.id,
      sources: [`${edge.id}:out`],
      targets: [`${edge.id}:in`],
    })),
  }
  const result = await engine.layout(graph)
  const positions = new Map(result.children?.map((node) => [node.id, node]))
  const routes = new Map(result.edges?.map((edge) => [edge.id, edge]))
  const placed = nodes.map((node) => {
    const position = positions.get(node.work_item_id)
    if (position?.x === undefined || position.y === undefined)
      throw new Error('Incomplete graph layout')
    return {
      ...node,
      x: position.x,
      y: position.y,
      width: NODE_WIDTH,
      height: NODE_HEIGHT,
      frameId: node.parent_id ?? NO_PARENT_FRAME,
    }
  })
  const edges = visible.map(({ id, link, ...ends }): RoutedEdge => {
    const sections = routes.get(id)?.sections
    if (!sections?.length) throw new Error('Incomplete graph route')
    return {
      id,
      ...ends,
      kind: link.kind,
      links: [{ from: link.from, to: link.to, kind: link.kind }],
      points: sections.flatMap((section) => [
        section.startPoint,
        ...(section.bendPoints ?? []),
        section.endPoint,
      ]),
    }
  })
  return {
    nodes: placed,
    frames: [],
    edges,
    width: result.width ?? MARGIN * 2,
    height: result.height ?? MARGIN * 2,
  }
}

/** Items nothing open is blocking, which is what can be started right now. */
export function frontier(source: GraphSource): WorkItemBrief[] {
  const ready = workableIds(source.nodes)
  return source.nodes.filter((node) => ready.has(node.work_item_id))
}

function edgeKey(edge: PlanningEdge): string {
  return `${edge.from}-${edge.to}-${edge.kind}`
}

/**
 * What the card in hand keeps bright: what it is linked to by any drawn link, and, through
 * the blocks that hold now, all that holds it up and all that it holds up. Blocks are
 * followed one way at a time, up from the card and down from it, never back: the other work
 * a blocker holds is not the card's. A discovery or a relation says where work came from
 * rather than what waits, so it lights its own end and is followed no further: followed on,
 * those links join nearly all of a space, and the whole field was lit.
 *
 * The walk goes from item to item over the links behind the lines, so two tasks folded into
 * one frame are not taken for one; `ids` holds the items reached and the drawn ends they
 * stand in.
 */
export function neighborhood(
  edges: readonly Pick<RoutedEdge, 'id' | 'links' | 'source' | 'target'>[],
  id: string,
  holds: (link: DrawnLink) => boolean,
): { edges: Set<string>; ids: Set<string> } {
  const blockers = new Map<string, string[]>()
  const blocked = new Map<string, string[]>()
  const held = (link: DrawnLink) => link.kind === 'blocks' && holds(link)
  for (const { from, to } of edges.flatMap((edge) => edge.links.filter((link) => held(link)))) {
    blockers.set(to, [...(blockers.get(to) ?? []), from])
    blocked.set(from, [...(blocked.get(from) ?? []), to])
  }
  const up = reached(blockers, id)
  const down = reached(blocked, id)
  const lit = (link: DrawnLink) =>
    link.from === id ||
    link.to === id ||
    (held(link) &&
      ((up.has(link.from) && up.has(link.to)) || (down.has(link.from) && down.has(link.to))))

  const ids = new Set<string>([id])
  const keys = new Set<string>()
  for (const edge of edges) {
    const links = edge.links.filter((link) => lit(link))
    if (links.length === 0) continue
    keys.add(edge.id)
    for (const end of [edge.source, edge.target]) ids.add(end)
    for (const link of links) ids.add(link.from).add(link.to)
  }
  return { ids, edges: keys }
}

/** `id` and all that `next` leads to from it; a visited set bounds a cycle. */
function reached(next: ReadonlyMap<string, readonly string[]>, id: string): Set<string> {
  const found = new Set<string>([id])
  // A set's iterator visits what is added while it runs.
  for (const current of found) for (const other of next.get(current) ?? []) found.add(other)
  return found
}
