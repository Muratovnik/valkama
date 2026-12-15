/**
 * Where the field's camera stands, and how the field reads at that distance.
 *
 * Vue Flow owns the viewport and its math; this decides when the camera moves,
 * and `graphCameraMove` decides where. The camera is the operator's: it is
 * placed when a scope opens, and after that a refresh never moves it, while a
 * new queue, search or switch, or a field that changed size, moves it only
 * when nothing drawn is left in sight — across, at the operator's zoom. A
 * camera already at the whole view follows the field's size, including a return to the same scope.
 * The nodes stay hidden until the first placement, so the field settles into a
 * graph rather than flashing oversized cards.
 *
 * Leaving the graph for the board and coming back keeps the camera: the field
 * unmounts with its view, so the last camera is held here by scope and given
 * back to a field that opens on the same one.
 *
 * The farthest out the camera goes is the field's whole view, for the drawing and
 * the size it has now (`minZoom`). Past it a header is a pixel or two and the map a
 * smudge. Vue Flow holds the button, the wheel and a pinch to that limit, and a move
 * that leaves the camera past it brings it back. On a phone-wide field the whole view
 * goes no further out than its cards read (`fieldZoomFloor`).
 *
 * The field's own chrome — the key above it, the controls below — stands in
 * strips of its own outside the flow, so no framing and no pan can put a node
 * under either.
 */

import { computed, nextTick, onBeforeUnmount, ref, toValue, watch } from 'vue'
import type { Ref, WatchSource } from 'vue'

import { useVueFlow } from '@vue-flow/core'
import type { ViewportTransform } from '@vue-flow/core'

import {
  graphAnchor,
  graphCameraMove,
  graphChosen,
  graphFit,
  graphReadableView,
  headerOnScreen,
  sameCamera,
  zoomGivenBack,
  zoomTaken,
} from '@/widgets/work-item-graph/utils/graphCamera.ts'
import type {
  GraphBranchFrame,
  GraphCameraCause,
  GraphFieldSize,
  HeldFrame,
  TakenZoom,
} from '@/widgets/work-item-graph/utils/graphCamera.ts'
import { farDashAt } from '@/widgets/work-item-graph/utils/graphEdgeRoute.ts'
import { graphFilterCamera } from '@/widgets/work-item-graph/utils/graphFilterCamera.ts'
import type { GraphFilterSight } from '@/widgets/work-item-graph/utils/graphFilterCamera.ts'
import { FRAME_GAP, GRAPH_ZOOM_MIN } from '@/widgets/work-item-graph/utils/graphLayout.ts'
import type { GraphLayout } from '@/widgets/work-item-graph/utils/graphLayout.ts'
import { revealView } from '@/widgets/work-item-graph/utils/graphReveal.ts'
import type { Box } from '@/widgets/work-item-graph/utils/graphWalk.ts'
import { fieldZoomFloor } from '@/widgets/work-item-graph/utils/graphZoomFloor.ts'

/**
 * Below this zoom a card's words are too small to read, so each node is drawn
 * as its state's colour and its reference instead: «Fit whole graph» on a long
 * chain is then a map of where the work stands, not a grid of grey specks.
 */
const OVERVIEW_ZOOM = 0.5
/** Below this the overview's grown words are under 10px on a screen, so a header says less, larger. */
const FAR_ZOOM = 0.25
/** Distinguish a zoom chosen by the operator from rounding in the camera. */
const CAMERA_ZOOM_TOLERANCE = 1e-6

/**
 * A workspace keeps its own framing while the board or list replaces its graph, and whether
 * that framing was the whole view, which a return to a field of another size fits again.
 */
export interface GraphCameraMemory {
  held?: { scope: string; taken: TakenZoom | null; viewport: ViewportTransform; whole: boolean }
}

interface CameraInput {
  /** The Vue Flow store this field's canvas and controls share. */
  flowId: string
  memory: GraphCameraMemory
  /**
   * Changes that narrow the same field anew: the queue, the search, the
   * switches. The field stays drawn while it is laid out again, and the camera
   * stays where it is unless nothing of the new layout is left in sight.
   */
  narrowings: WatchSource[]
  placed: Ref<GraphLayout | null>
  /** Changes that open a different scope rather than a new reading of this one. */
  scopes: WatchSource[]
  /** The branch of the chain the card chose, which the camera frames whole. */
  branch: () => GraphBranchFrame | null
  /** The chain's root, which the camera starts on, in chain scope. */
  rootId: () => string | null
  selectedId: () => string | null
}

export function useGraphCamera(input: CameraInput) {
  const { dimensions, setViewport, viewport, viewportRef, vueFlowRef } = useVueFlow({
    id: input.flowId,
  })
  /** The field's size and its floor, read together: a width that crosses a phone's moves both. */
  const field = (): GraphFieldSize => ({
    ...dimensions.value,
    floor: fieldZoomFloor(vueFlowRef.value),
  })
  /**
   * The field as it stands now, measured as Vue Flow measures it. Vue Flow's own size learns a
   * change only from a resize observation, which comes after the update that made it: words a
   * layout brings to the key can make the strip above the field a row taller in the very update
   * that places the camera, which would then frame a field taller than the one it draws in. A
   * placement reads this; the limit (`minZoom`) follows the observation a frame later, so no
   * render forces a layout of its own.
   */
  const fieldNow = (): GraphFieldSize => {
    const flow = viewportRef.value
    const drawn = flow && flow.offsetWidth > 0 && flow.offsetHeight > 0
    return drawn
      ? {
          width: flow.offsetWidth,
          height: flow.offsetHeight,
          floor: fieldZoomFloor(vueFlowRef.value),
        }
      : field()
  }
  const flowReady = ref(false)
  const fitted = ref(false)
  let cameraRequest = 0
  /** The operator's zoom the last fold took, given back when that frame opens again. */
  let taken: TakenZoom | null = null
  let lookedAt: string | null = null
  let filterSight: GraphFilterSight | null = null

  function lookAt(target: string) {
    lookedAt = target
  }

  function fieldOrigin() {
    const bounds = viewportRef.value?.getBoundingClientRect()
    return { x: bounds?.left ?? 0, y: bounds?.top ?? 0 }
  }

  function holdFilter() {
    const graph = input.placed.value
    if (!graph || !fitted.value) return
    filterSight = {
      camera: { ...viewport.value },
      dimensions: fieldNow(),
      graph,
      origin: fieldOrigin(),
      overview: overview.value,
      target: lookedAt,
    }
  }

  function placeFilter(graph: GraphLayout, size: GraphFieldSize) {
    const before = filterSight
    filterSight = null
    return before && sameCamera(viewport.value, before.camera, CAMERA_ZOOM_TOLERANCE)
      ? graphFilterCamera(before, graph, size, fieldOrigin())
      : null
  }

  const scopeKey = () => JSON.stringify(input.scopes.map((source) => toValue(source)))
  onBeforeUnmount(() => {
    cameraRequest += 1
    if (fitted.value)
      input.memory.held = {
        scope: scopeKey(),
        viewport: { ...viewport.value },
        taken,
        whole: atWhole(wholeForField.value),
      }
  })

  /**
   * Where the camera goes for `cause`. Until the field is first placed every
   * cause is an opening, and the camera held for this scope, if any, is the
   * opening it returns to — moved across only if nothing is left in its sight —
   * with the zoom a fold had taken there.
   */
  function destination(
    cause: GraphCameraCause,
    placed: GraphLayout,
    frame: HeldFrame | null,
    previousWhole: ViewportTransform | null,
  ) {
    const opening = !fitted.value
    const back = opening && input.memory.held?.scope === scopeKey() ? input.memory.held : null
    const size = fieldNow()
    if (back) {
      taken = back.taken
      const held = back.viewport
      return back.whole
        ? (graphFit(placed, size)?.viewport ?? held)
        : (graphCameraMove('resized', placed, { camera: held, dimensions: size }) ?? held)
    }
    // The filter's new legend can resize the field before its new drawing arrives.
    if (filterSight && placed !== filterSight.graph) {
      const kept = placeFilter(placed, size)
      // A target the new drawing left where it stood needs no move at all.
      if (kept) return sameCamera(kept, viewport.value, CAMERA_ZOOM_TOLERANCE) ? null : kept
    }
    if (!opening && atWhole(previousWhole)) return graphFit(placed, size)?.viewport ?? null
    return graphCameraMove(
      opening ? 'open' : cause,
      placed,
      { camera: viewport.value, dimensions: size, held: frame },
      { branch: input.branch(), selectedId: input.selectedId(), rootId: input.rootId() },
    )
  }

  /** Put the camera where `cause` sends it, once the DOM has the projection. */
  function place(
    cause: GraphCameraCause,
    frame: HeldFrame | null = null,
    previousWhole: ViewportTransform | null = null,
  ) {
    if (!flowReady.value) return
    const request = ++cameraRequest
    void nextTick(async () => {
      const placed = input.placed.value
      if (!flowReady.value || request !== cameraRequest || !placed) return
      const target = destination(cause, placed, frame, previousWhole)
      if (!target) return
      const before = { ...viewport.value }
      const positioned = await setViewport(target, { duration: 0 })
      if (request !== cameraRequest || !positioned) return
      fitted.value = true
      if (cause === 'toggled' && frame)
        taken = zoomTaken(frame.frameId, before, { ...viewport.value })
    })
  }

  /**
   * Bring one target into sight when the keyboard reaches it (`revealView`): whether the camera
   * moves for it, which it does not when the target is in sight already.
   */
  function reveal(node: Box, margin = FRAME_GAP, visibleWidth?: number): boolean {
    const dimensionsToRevealIn = {
      ...dimensions.value,
      width: visibleWidth ?? dimensions.value.width,
    }
    const target = revealView(node, viewport.value, dimensionsToRevealIn, margin)
    if (target) void setViewport(target, { duration: 0 })
    return target !== null
  }

  /** A different scope: the camera it held for the last one means nothing here. */
  function open() {
    input.memory.held = undefined
    filterSight = null
    lookedAt = null
    taken = null
    fitted.value = false
    place('open')
  }

  let narrowed = false
  watch(input.narrowings, () => {
    narrowed = true
  })
  /** The frame the operator is folding or opening, and where its header stood on the screen. */
  let held: HeldFrame | null = null
  /**
   * Hold a frame's header where it stands on the screen while the frame folds
   * or opens; call it before the fold. The next layout moves the camera across,
   * at the same zoom, so the header stays under the hand that pressed it — or at
   * the zoom this frame's fold took, which it gives back as it opens, while the
   * camera stands where that fold left it. Any fold or opening ends that memory,
   * and only a fold that raises the zoom starts it again.
   */
  function holdFrame(frameId: string) {
    filterSight = null
    const placed = input.placed.value
    const screen = placed ? headerOnScreen(placed, frameId, viewport.value) : null
    const zoom = zoomGivenBack(taken, frameId, viewport.value)
    taken = null
    held = screen ? { frameId, screen, ...(zoom === undefined ? {} : { zoom }) } : null
  }
  // A narrowing lays the field out again while the initialized Vue Flow canvas
  // stays mounted, and the projection is briefly absent while it does; neither
  // forgets where the camera stands.
  watch(input.placed, (projection) => {
    if (!projection) return
    if (held) place('toggled', held)
    else place(narrowed ? 'narrowed' : 'refresh')
    held = null
    narrowed = false
  })

  /**
   * The whole view. It keeps its last value while the projection is absent during a layout,
   * or the field has no size, so the limit does not drop and come back. Besides its zoom
   * limit, a resize needs the old size's whole view to tell a fit from a pan.
   */
  const fit = computed((last: ReturnType<typeof graphFit> = null) => {
    const placed = input.placed.value
    return (placed && graphFit(placed, field())) ?? last
  })
  const wholeForField = computed(() => fit.value?.viewport ?? null)
  const minZoom = computed(() => wholeForField.value?.zoom ?? GRAPH_ZOOM_MIN)

  function atWhole(whole: ViewportTransform | null) {
    return whole !== null && sameCamera(viewport.value, whole, CAMERA_ZOOM_TOLERANCE)
  }

  watch(
    [() => dimensions.value.width, () => dimensions.value.height, wholeForField],
    ([width, height], [oldWidth, oldHeight, previousWhole]) => {
      if (width !== oldWidth || height !== oldHeight) place('resized', null, previousWhole)
    },
  )
  watch(input.scopes, open)

  const anchorOptions = () => ({
    branch: input.branch(),
    selectedId: input.selectedId(),
    rootId: input.rootId(),
  })

  /** «Fit whole graph»: set outright, so the limit, which is only as new as the last draw, cannot hold it. */
  function fitWhole() {
    const placed = input.placed.value
    const whole = placed && graphFit(placed, fieldNow())
    if (whole) void setViewport(whole.viewport, { duration: 0 })
  }

  /** Zoomed out past reading: cards are blocks and headers bands, their folds hidden. */
  const overview = computed(() => (viewport?.value.zoom ?? 1) < OVERVIEW_ZOOM)
  const far = computed(() => (viewport?.value.zoom ?? 1) < FAR_ZOOM)
  /** A context line's dash out where its own is under a pixel, none nearer in. */
  const farDash = computed(() => farDashAt(viewport?.value.zoom ?? 1))

  async function readNode(): Promise<string | null> {
    const placed = input.placed.value
    if (!placed) return null
    const dimensions = fieldNow()
    const sight = { camera: viewport.value, dimensions, overview: overview.value }
    // Prefer a card. A fully folded graph may only have a frame header to enter.
    const cards = placed.nodes.length ? { ...placed, frames: [] } : placed
    const target = graphAnchor(cards, anchorOptions(), sight)
    if (!target) return null
    await setViewport(graphReadableView(target, dimensions, viewport.value.zoom), { duration: 0 })
    return target.id
  }

  return {
    fitted,
    /**
     * The target the keyboard enters the field on: once the camera is placed,
     * the one in sight where the operator is looking (`graphAnchor`).
     */
    anchorId: computed(() => {
      const placed = input.placed.value
      if (!placed) return null
      const sight = fitted.value
        ? { camera: viewport.value, dimensions: dimensions.value, overview: overview.value }
        : null
      return graphAnchor(placed, anchorOptions(), sight)?.id ?? null
    }),
    /**
     * The target focus takes when the field arrives where the host asked: what was asked
     * for (`graphChosen`), else the target the keyboard enters on.
     */
    arrivalId: computed(() => {
      const placed = input.placed.value
      const chosen = placed ? graphChosen(placed, anchorOptions(), overview.value) : undefined
      return chosen?.id ?? null
    }),
    farDash,
    far,
    fitPartial: computed(() => fit.value?.partial ?? false),
    fitSmallText: computed(() => fit.value?.smallText ?? false),
    fitWhole,
    holdFilter,
    holdFrame,
    lookAt,
    minZoom,
    overview,
    readNode,
    onFlowInit: () => {
      flowReady.value = true
      place('open')
    },
    reveal,
  }
}
