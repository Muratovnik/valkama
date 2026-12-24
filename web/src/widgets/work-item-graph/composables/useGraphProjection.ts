/**
 * The graph the field draws: what is laid out, and what is lit.
 *
 * The items and links arrive from the host rather than from a fetch of their
 * own. The Board era had this composable call the server, which meant the graph
 * and the board could disagree mid-refresh and two requests raced for one
 * screen; the neutral read model is fetched once above and all three views
 * project from that same answer.
 *
 * A layout runs only when the field's structure changes — what is drawn, in
 * which frame, folded or not, and which lines join it (`graphFrames`). Every
 * agent's turn arrives as a new frame of the stream, and laying the field out
 * for each one moved nothing and cost a layout; so a state, a holder, live work
 * or a title is laid on the placed field by id instead (`drawn`), and `placed`
 * keeps the geometry the last layout gave.
 *
 * Focus is kept while what it lights is drawn: a focus that survived a change
 * of scope would light an unrelated node, so a new scope clears it, and a new
 * layout clears it only when its node is gone. A pointer lights nothing.
 */

import { computed, onScopeDispose, ref, shallowRef, watch } from 'vue'
import type { ComputedRef, Ref } from 'vue'

import { useGraphFrames } from '@/widgets/work-item-graph/composables/useGraphFrames.ts'
import { createGraphFocus, reduceGraphFocus } from '@/widgets/work-item-graph/utils/graphFocus.ts'
import type {
  GraphFocusContext,
  GraphFocusEvent,
} from '@/widgets/work-item-graph/utils/graphFocus.ts'
import { frameProjection } from '@/widgets/work-item-graph/utils/graphFrames.ts'
import type { FrameProjection } from '@/widgets/work-item-graph/utils/graphFrames.ts'
import type { LiveWork, PlacedFrame } from '@/widgets/work-item-graph/utils/graphGeometry.ts'
import {
  doneCount,
  frontier,
  layout,
  neighborhood,
  workNodes,
} from '@/widgets/work-item-graph/utils/graphLayout.ts'
import type {
  GraphLayout,
  GraphScope,
  GraphSource,
} from '@/widgets/work-item-graph/utils/graphLayout.ts'
import { createGraphLayoutRunner } from '@/widgets/work-item-graph/utils/graphLayoutRunner.ts'
import { layoutFrames } from '@/widgets/work-item-graph/utils/graphLayoutTree.ts'
import type { FrameHeaders } from '@/widgets/work-item-graph/utils/graphLayoutTree.ts'

import { openBlocks } from '@/entities/work-item/utils/waiting.ts'
import { WORK_ITEM_TREE } from '@/entities/work-item/utils/workTree.ts'

import type { WorkItemBrief } from '@/shared/api/planningModel.ts'

/** What the host is showing, read fresh on every change. */
type ProjectionInput = () => {
  edges: GraphSource['edges']
  /** What the field draws from: the whole space, or what a queue or search let through. */
  nodes: GraphSource['nodes']
  open: boolean
  scopeKind: GraphScope['kind']
  scopeRootId: string | null
  space: string
  version: number
  /**
   * The far ends of the links with other spaces the read holds no item for, every one and
   * those the filter let through. They stand in their space's frame and count nowhere else.
   */
  ends?: OtherSpaceEnds
  /** An active filter may match every item. */
  filtered?: boolean
  /** The server's `live_work`: the items an agent's session is working on now. */
  live?: Readonly<Record<string, LiveWork>>
  /** The chain's member ids, in chain scope. */
  members?: readonly string[]
  /**
   * The whole space, when `nodes` is what a filter let through: a frame counts
   * its goal's work, not the filter's.
   */
  spaceItems?: GraphSource['nodes']
}

/** The far ends of the links with other spaces, as the host narrowed them. */
export interface OtherSpaceEnds {
  all: readonly WorkItemBrief[]
  shown: readonly WorkItemBrief[]
}

/** The heights of a projection's headers as they are drawn, and the projection measured. */
export interface MeasuredHeaders {
  heights: FrameHeaders
  /** The `key` of the projection whose headers these are. */
  key: string
}

/** What the host adds to the field it draws, beyond what it shows. */
interface ProjectionOptions {
  /** The chain's own «show closed», which the host keeps beside the chain. */
  chainShowDone?: Ref<boolean>
  /**
   * The host measures each header as it draws (`measure`), and a frame layout waits for
   * it; without that every frame gets `FRAME_HEADER`.
   */
  measured?: boolean
  /** The workspace's whole-space choice, retained across view changes. */
  spaceShowDone?: Ref<boolean>
  /** The branch the card pinned, which stays lit while it is let go. */
  branch?: () => ReadonlySet<string> | null
}

export type GraphProjection = {
  /** The placed field with today's items, frames and links laid on it by id. */
  drawn: ComputedRef<GraphLayout | null>
  emptyOpen: ComputedRef<boolean>
  emptySpace: ComputedRef<boolean>
  failed: Ref<boolean>
  focusSet: ComputedRef<ReturnType<typeof neighborhood> | null>
  /** The drawn frames, with today's counts. */
  frames: ComputedRef<PlacedFrame[]>
  hiddenDone: ComputedRef<number>
  includesOtherSpaces: ComputedRef<boolean>
  /**
   * The card in hand, whose lineage the field lights when no branch is pinned: the one the
   * keyboard stands on, else the one open in the side panel while it is drawn as a card.
   */
  inHand: ComputedRef<string | null>
  live: ComputedRef<Readonly<Record<string, LiveWork>>>
  openTotal: ComputedRef<number>
  pending: Ref<boolean>
  /** The geometry of the last layout; it changes only when a layout lands. */
  placed: Ref<GraphLayout | null>
  /** The frames the next layout lays out, whose headers are measured before it runs. */
  projected: ComputedRef<FrameProjection | null>
  ready: ComputedRef<WorkItemBrief[]>
  showDone: Ref<boolean>
  /** The spaces whose links the read could not read, by key; `''` for one nothing names. */
  unread: ComputedRef<string[]>
  applyFocus: (event: GraphFocusEvent) => void
  /** Whether a drawn frame is folded now. */
  folded: (frameId: string) => boolean
  /** The headers of `projected`, as they are drawn. */
  measure: (headers: MeasuredHeaders) => void
  retry: () => void
  /** Fold a drawn frame or open it; the choice is kept for the space. */
  toggle: (frameId: string) => void
}

/** Today's items, frames and links laid on a placed field by id; its geometry stays. */
function decorate(
  geometry: GraphLayout,
  items: ReadonlyMap<string, WorkItemBrief>,
  projection: FrameProjection | null,
): GraphLayout {
  const frames = new Map(projection?.frames.map((frame) => [frame.id, frame]))
  const lines = new Map(projection?.edges.map((edge) => [edge.id, edge]))
  return {
    ...geometry,
    nodes: geometry.nodes.map((node) => {
      const item = items.get(node.work_item_id)
      if (!item) return node
      const { x, y, width, height, frameId } = node
      return { ...item, x, y, width, height, frameId }
    }),
    frames: geometry.frames.map((frame) => {
      const now = frames.get(frame.id)
      return now
        ? {
            ...frame,
            goal: now.goal,
            progress: now.progress,
            members: now.members,
            visible: now.visible,
            matches: now.matches,
          }
        : frame
    }),
    edges: geometry.edges.map((edge) => ({
      ...edge,
      links: lines.get(edge.id)?.links ?? edge.links,
    })),
  }
}

export function useGraphProjection(
  input: ProjectionInput,
  selected: () => string | null = () => null,
  options: ProjectionOptions = {},
): GraphProjection {
  const {
    branch = () => null,
    chainShowDone = ref(false),
    spaceShowDone = ref(false),
    measured = false,
  } = options
  const headers = shallowRef<MeasuredHeaders | null>(null)
  /**
   * Whether closed work is drawn, held once for the space and once for the
   * chain in view. A chain opens on its open part whatever the space was set to,
   * and leaving it gives the space back the filter it had: one flag for both made
   * the closed members asked for in a chain arrive in the whole space as "All".
   * The chain's flag is the host's — the address keeps it beside the chain, and
   * drops it when the chain is left or another named.
   */
  const inChain = () => input().scopeKind === 'chain'
  const showDone = computed({
    get: () => (inChain() ? chainShowDone.value : spaceShowDone.value),
    set: (value: boolean) => {
      if (inChain()) chainShowDone.value = value
      else spaceShowDone.value = value
    },
  })
  const focus = ref<ReturnType<typeof createGraphFocus>>(
    createGraphFocus({ ...input(), showDone: false }),
  )
  const spaceFrames = useGraphFrames(() => input().space)
  const chainFrames = useGraphFrames(() => input().space, 'chain')
  /** The fold choices of the field in view: a chain keeps its own. */
  const frameChoices = () => (inChain() ? chainFrames : spaceFrames)

  const source = computed<GraphSource | null>(() => {
    const now = input()
    return now.open && now.space ? { nodes: now.nodes, edges: now.edges } : null
  })

  // The graph follows the scope rail: the selected scope decides what is drawn,
  // so the heading above and the field below never disagree.
  const scope = computed<GraphScope>(() => {
    const now = input()
    return now.scopeKind === 'chain'
      ? { kind: now.scopeKind, scopeRootId: now.scopeRootId, members: now.members ?? [] }
      : { kind: now.scopeKind, scopeRootId: now.scopeRootId }
  })

  /** A filter can match the entire space. A host can also supply a subset directly. */
  const shown = computed(() => {
    const { ends, filtered, nodes, spaceItems } = input()
    const narrowed =
      filtered ||
      (spaceItems && spaceItems.length !== nodes.length) ||
      (ends && ends.all.length !== ends.shown.length)
    return narrowed
      ? new Set([...nodes, ...(ends?.shown ?? [])].map((node) => node.work_item_id))
      : null
  })
  /** What a frame is made of: the whole space and the far ends of its links. */
  const frameItems = computed(() => [
    ...(input().spaceItems ?? input().nodes),
    ...(input().ends?.all ?? []),
  ])
  const itemsById = computed(
    () => new Map(frameItems.value.map((item) => [item.work_item_id, item])),
  )

  /**
   * A chain's own items, its root and its members, when its root holds work; null
   * otherwise. A chain grown from a task holds no goal of its own to frame it, and
   * keeps its flat drawing.
   */
  const chainItems = computed(() => {
    const now = scope.value
    if (now.kind !== 'chain' || now.scopeRootId === null) return null
    const root = itemsById.value.get(now.scopeRootId)
    if (!root || !WORK_ITEM_TREE.isContainer(root)) return null
    const chain = new Set([now.scopeRootId, ...(now.members ?? [])])
    return frameItems.value.filter((item) => chain.has(item.work_item_id))
  })

  /** The whole space as frames, and a chain whose root holds work; a chain of a task is flat. */
  const projection = computed<FrameProjection | null>(() => {
    if (!source.value) return null
    const chain = chainItems.value
    if (scope.value.kind !== 'all' && !chain) return null
    return frameProjection({
      items: chain ?? frameItems.value,
      links: source.value.edges,
      showDone: showDone.value,
      shown: shown.value,
      choices: frameChoices().choices.value,
      chainRootId: chain ? scope.value.scopeRootId : null,
    })
  })

  /** What a flat drawing depends on: its cards and the lines among them. */
  const flatKey = computed(() => {
    if (!source.value || projection.value) return ''
    const cards = workNodes(source.value, showDone.value, scope.value).map((n) => n.work_item_id)
    const present = new Set(cards)
    const lines = source.value.edges
      .filter((edge) => edge.kind !== 'parent' && present.has(edge.from) && present.has(edge.to))
      .map((edge) => `${edge.from}>${edge.to}:${edge.kind}`)
    return JSON.stringify([cards.sort(), lines.sort()])
  })

  /** The scope a layout belongs to: a new one leaves nothing of the last drawn. */
  const context = computed(() => JSON.stringify([input().space, scope.value, showDone.value]))
  /**
   * How tall each header is, as the header draws it; null while the frames just
   * projected are still to be measured, and a layout waits for them.
   */
  const heights = computed<FrameHeaders | null>(() => {
    const frames = projection.value
    if (!frames?.frames.length || !measured) return new Map()
    return headers.value?.key === frames.key ? headers.value.heights : null
  })
  /**
   * Everything the geometry depends on; a layout runs when, and only when, it changes.
   * A header's height is part of it, so a title or a count that takes another line lays
   * the field out again and one that does not lays nothing out.
   */
  const structure = computed(() => {
    if (!source.value) return ''
    const frames = projection.value
    const sizes = frames?.frames.map((frame) => heights.value?.get(frame.id) ?? '?') ?? []
    return `${context.value}|${frames?.key ?? flatKey.value}|${sizes.join(',')}`
  })

  const placed = shallowRef<GraphLayout | null>(null)
  const pending = ref(false)
  const failed = ref(false)
  const attempt = ref(0)
  let request = 0
  let placedContext = ''
  // One worker for as long as the field is drawn, and a layout that never answers
  // is stopped, which ends that worker rather than leaving it running.
  const runner = createGraphLayoutRunner()
  let timeout: ReturnType<typeof setTimeout> | undefined
  onScopeDispose(() => {
    request += 1
    clearTimeout(timeout)
    runner.dispose()
  })

  watch(
    [structure, attempt],
    async () => {
      const current = ++request
      clearTimeout(timeout)
      runner.stop()
      const data = source.value
      if (!data || placedContext !== context.value) placed.value = null
      placedContext = context.value
      pending.value = Boolean(data)
      failed.value = false
      // Pending until the headers are measured: a layout now would be laid out again.
      if (!data || !heights.value) return
      timeout = setTimeout(() => runner.stop(), 30_000)
      const frames = projection.value
      try {
        const result = frames
          ? await layoutFrames(frames, runner, heights.value)
          : await layout(data, runner, showDone.value, scope.value)
        if (request === current) placed.value = result
      } catch {
        if (request === current) failed.value = true
      } finally {
        if (request === current) {
          clearTimeout(timeout)
          pending.value = false
        }
      }
    },
    { immediate: true },
  )

  const drawn = computed(() =>
    placed.value ? decorate(placed.value, itemsById.value, projection.value) : null,
  )
  const frames = computed(() => drawn.value?.frames ?? [])

  const focusContext = computed<GraphFocusContext>(() => ({
    ...input(),
    showDone: showDone.value,
  }))
  const resetFocus = () => {
    focus.value = reduceGraphFocus(focus.value, { type: 'reset', context: focusContext.value })
  }
  // A different field: whatever was lit belongs to the last one. Each part is
  // a source of its own: one getter returning a fresh array would count every
  // new frame of the stream as a change.
  watch(
    [() => input().open, () => input().space, () => input().scopeKind, () => input().scopeRootId],
    resetFocus,
  )
  // A new layout of the same field keeps what is lit while it is still drawn.
  watch(placed, (geometry) => {
    const lit = focus.value.focused
    const ids = new Set([
      ...(geometry?.nodes.map((node) => node.work_item_id) ?? []),
      ...(geometry?.frames.map((frame) => frame.id) ?? []),
    ])
    if (lit !== null && !ids.has(lit)) resetFocus()
  })

  function retry() {
    attempt.value += 1
  }
  const scopedOpen = computed(() =>
    source.value ? workNodes(source.value, false, scope.value) : [],
  )
  const ready = computed(() => {
    if (!source.value) return []
    const workable = new Set(frontier(source.value).map((node) => node.work_item_id))
    return scopedOpen.value.filter((node) => workable.has(node.work_item_id))
  })
  const openTotal = computed(() =>
    scope.value.kind === 'all'
      ? (source.value?.nodes.filter((node) => node.open).length ?? 0)
      : scopedOpen.value.length,
  )
  const hiddenDone = computed(() => {
    if (!source.value) return 0
    if (projection.value?.closedInChain !== undefined) return projection.value.closedInChain
    return scope.value.kind === 'all'
      ? source.value.nodes.length - openTotal.value
      : doneCount(source.value, scope.value)
  })

  /** The blocks that hold now, read as the cards' own «waits for» reads them. */
  const holding = computed(
    () =>
      new Set(
        [...openBlocks(input().edges, frameItems.value)]
          .filter(({ to }) => itemsById.value.get(to)?.open)
          .map(({ from, to }) => `${from}>${to}`),
      ),
  )

  /**
   * Focus lights what the card in hand is linked to, what holds it up and what it holds
   * up, however far (`neighborhood`). The rest of the field dims.
   *
   * A branch of the chain the card chose stays lit instead, with the links
   * inside it, until it is let go: the keyboard walking it keeps it lit. A
   * pointer resting on a node lights nothing and dims nothing.
   */
  const inHand = computed(() => {
    if (!placed.value) return null
    const selection = selected()
    const selectedVisible = placed.value.nodes.some((node) => node.work_item_id === selection)
    return focus.value.focused ?? (selectedVisible ? selection : null)
  })
  const focusSet = computed(() => {
    if (!placed.value) return null
    const pinned = branch()
    if (pinned) {
      const edges = placed.value.edges.filter(
        (edge) => pinned.has(edge.source) && pinned.has(edge.target),
      )
      return { ids: new Set(pinned), edges: new Set(edges.map((edge) => edge.id)) }
    }
    return inHand.value === null || !drawn.value
      ? null
      : neighborhood(drawn.value.edges, inHand.value, ({ from, to }) =>
          holding.value.has(`${from}>${to}`),
        )
  })

  const emptySpace = computed(
    () =>
      Boolean(source.value) &&
      !projection.value?.frames.length &&
      openTotal.value + hiddenDone.value === 0,
  )
  const emptyOpen = computed(
    () =>
      Boolean(source.value) &&
      !projection.value?.frames.length &&
      !emptySpace.value &&
      !showDone.value &&
      openTotal.value === 0,
  )

  function applyFocus(event: GraphFocusEvent) {
    focus.value = reduceGraphFocus(focus.value, event)
  }

  const frameNow = (frameId: string) =>
    projection.value?.frames.find((frame) => frame.id === frameId)

  return {
    applyFocus,
    drawn,
    emptyOpen,
    emptySpace,
    includesOtherSpaces: computed(
      () => !inChain() && Boolean(source.value?.nodes.some((node) => node.other_space)),
    ),
    failed,
    focusSet,
    inHand,
    folded: (frameId) => frameNow(frameId)?.folded ?? false,
    frames,
    hiddenDone,
    live: computed(() => input().live ?? {}),
    measure: (now) => {
      headers.value = now
    },
    openTotal,
    pending,
    placed,
    projected: projection,
    ready,
    retry,
    showDone,
    unread: computed(() => projection.value?.unread ?? []),
    toggle: (frameId) => {
      const frame = frameNow(frameId)
      if (frame?.foldable) frameChoices().toggle(frame, shown.value !== null)
    },
  }
}
