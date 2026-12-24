/**
 * The field as one Tab stop, as the board is.
 *
 * The stop is the target the keyboard last stood on while it is still drawn —
 * a card, or a frame header's fold or open button — and when a fold took it
 * off the field, the fold button of the frame that hides it; else the target
 * the camera is placed around. The arrows, Home and End walk the rest
 * (`graphWalk`), and the camera follows the keyboard to whatever it reaches.
 * Enter and Space are the target's own button: a card opens as a click opens
 * it, and hands focus back to the target it was opened from.
 *
 * A target's button carries `data-walk-target` with the target's id; a card
 * drawn without it is still found by its node.
 *
 * Vue Flow's own keyboard handling stays off (`disable-keyboard-a11y`): it
 * selects and moves nodes, which this field never does, and it told a screen
 * reader that every node could be moved with the arrows.
 */

import { computed, nextTick, onScopeDispose, ref, watch } from 'vue'
import type { Ref } from 'vue'

import type { GraphLayout } from '@/widgets/work-item-graph/utils/graphLayout.ts'
import {
  foldOf,
  foldTarget,
  frameTarget,
  graphWalk,
  isGraphWalkKey,
  sightBox,
  walkTargets,
} from '@/widgets/work-item-graph/utils/graphWalk.ts'
import type { Box, WalkTarget } from '@/widgets/work-item-graph/utils/graphWalk.ts'

import { focusOnNothing } from '@/shared/lib/focusRight.ts'

/** How long a closing card may keep focus before the field stops waiting for it. */
const HANDOVER_MS = 2000

interface KeyboardInput {
  /** The target the camera is placed around, which the keyboard enters on. */
  anchorId: Ref<string | null>
  /** What the host asked the field to show, which focus takes on arrival; null for nothing. */
  arrivalId: Ref<string | null>
  /** The frame the field's nodes are drawn in. */
  canvas: Readonly<Ref<HTMLElement | null>>
  /** The camera has framed the field. */
  fitted: Ref<boolean>
  /** Zoomed out past reading, where a header's fold is hidden and is no target. */
  overview: Ref<boolean>
  placed: Ref<GraphLayout | null>
  /** Moves each time the host asks the field to take focus once it is framed. */
  focusRequest: () => number | undefined
  /** Bring a target into sight, `margin` clear of the flow's edges. */
  reveal: (box: Box, margin?: number) => void
}

/** The target a button in the field stands for, or null for anything else. */
function targetOf(element: HTMLElement): string | null {
  const marked = element.dataset.walkTarget
  if (marked !== undefined) return marked
  if (!element.classList.contains('flow-node-card')) return null
  return element.closest<HTMLElement>('.vue-flow__node')?.dataset.id ?? null
}

/** The frames round a target, innermost first: where it goes when a fold hides it. */
function lineage(graph: GraphLayout, target: WalkTarget): string[] {
  const parents = new Map(graph.frames.map((frame) => [frame.id, frame.parentId]))
  const chain: string[] = []
  for (
    let at: string | null | undefined = target.frameId;
    at && !chain.includes(at);
    at = parents.get(at)
  )
    chain.push(at)
  return chain
}

export function useGraphKeyboard(input: KeyboardInput) {
  const current = ref<string | null>(null)
  /** The frames round the target the keyboard last stood on, innermost first. */
  let currentFrames: string[] = []
  /** The target the field is putting focus on itself, rather than the operator walking to it. */
  let placing: string | null = null
  const targets = computed(() =>
    input.placed.value ? walkTargets(input.placed.value, { overview: input.overview.value }) : [],
  )
  const placedNode = (id: string | null) =>
    id === null ? undefined : targets.value.find((target) => target.id === id)

  /** The goal's button beside a header's fold, while the fold itself is not drawn. */
  function besideFold(id: string | null): string | null {
    const frameId = id === null ? null : foldOf(id)
    const goal = frameId === null ? null : frameTarget(frameId)
    return goal !== null && placedNode(goal) ? goal : null
  }

  /**
   * The stop: the target the keyboard stood on, while drawn; a header's fold the
   * overview hides gives way to the goal's button beside it, and comes back at
   * reading size; once a fold hid the target, the fold button of the innermost
   * frame round it still drawn; else the anchor.
   */
  const tabStop = computed(() => {
    if (placedNode(current.value)) return current.value
    const beside = besideFold(current.value)
    if (beside) return beside
    const fold = currentFrames.map((frameId) => foldTarget(frameId)).find((id) => placedNode(id))
    return fold ?? input.anchorId.value
  })

  /** The stop focus was handed to when its own target stopped being drawn. */
  let handed: string | null = null
  /**
   * Focus on a target the field stops drawing — a fold the zoom hides, by the
   * wheel, «Zoom out» or «Fit whole graph» alike — moves to the stop before the
   * field hides it, and so never drops to the page. It is the field's own move:
   * the keyboard still stands where it stood, and the camera stays.
   */
  watch(targets, () => {
    const id = current.value
    if (id === null || placedNode(id)) return
    const button = nodeButton(id)
    const stop = tabStop.value
    if (!button || document.activeElement !== button || stop === null || stop === id) return
    handed = stop
    nodeButton(stop)?.focus({ preventScroll: true })
  })

  /** Remember where the keyboard stands, and the frames round it. */
  function standOn(id: string) {
    current.value = id
    const target = placedNode(id)
    const graph = input.placed.value
    if (target && graph) currentFrames = lineage(graph, target)
  }

  function nodeButton(id: string): HTMLElement | null {
    const canvas = input.canvas.value
    return (
      canvas?.querySelector<HTMLElement>(`[data-walk-target="${CSS.escape(id)}"]`) ??
      canvas?.querySelector<HTMLElement>(
        `.vue-flow__node[data-id="${CSS.escape(id)}"] .flow-node-card`,
      ) ??
      null
    )
  }

  /**
   * Move the keyboard to one node: the camera brings it into sight, then it
   * takes focus. False when it could not: Vue Flow keeps a node hidden until it
   * has measured it, and a hidden node takes no focus.
   */
  async function focusNode(id: string): Promise<boolean> {
    standOn(id)
    const node = placedNode(id)
    if (node) input.reveal(sightBox(node))
    await nextTick()
    const button = nodeButton(id)
    // The camera placed it; the browser must not scroll the flow's clipped box to it too.
    button?.focus({ preventScroll: true })
    return button !== null && document.activeElement === button
  }

  /**
   * Move the keyboard to a drawn end, as a walk to it would: a card, or a frame's header —
   * its fold button first when the frame is folded, so the next key opens what the frame
   * hides, else the goal's. False when no target of it is drawn.
   */
  function walkTo(end: string): boolean {
    const frame = input.placed.value?.frames.find((each) => each.id === end)
    let order = [end]
    if (frame?.folded) order = [foldTarget(end), frameTarget(end)]
    else if (frame) order = [frameTarget(end), foldTarget(end)]
    const id = order.find((each) => placedNode(each))
    if (id !== undefined) void focusNode(id)
    return id !== undefined
  }

  function onKeydown(event: KeyboardEvent) {
    if (!isGraphWalkKey(event.key) || event.altKey || event.ctrlKey || event.metaKey) return
    const target = event.target instanceof HTMLElement ? event.target : null
    const from = target ? targetOf(target) : null
    if (from === null || !input.placed.value) return
    // The keys walk the field and never reach Vue Flow, which would pan or move.
    event.preventDefault()
    const next = graphWalk(targets.value, from, event.key)
    if (next !== null && next !== from) void focusNode(next)
  }

  /**
   * A node took focus, by whatever means. It becomes the stop, and focus that
   * came by keyboard from elsewhere — Tab, or back from the card — lands on a
   * node the operator can see. False when the field put focus there itself on
   * arrival: that is where the operator is, not a node they walked to, so it
   * lights no lineage over what they asked to see.
   */
  function onFocus(id: string): boolean {
    if (handed === id) {
      handed = null
      return false
    }
    standOn(id)
    const node = placedNode(id)
    if (node && nodeButton(id)?.matches(':focus-visible')) input.reveal(sightBox(node), 0)
    const placed = placing === id
    placing = null
    return !placed
  }

  /**
   * The card asked for the graph and closes, and focus would fall to the page.
   * Once the camera has framed what was asked for, focus takes it — as soon as
   * the closing card lets focus go, which may be after the framing, and also
   * when the card gives focus back to the field, to the header that opened it.
   * What was asked for is read when focus is given, not when it was asked: a
   * branch reaches the field after the request does. Should it reach the field
   * after focus was given, focus follows it while it still stands where the
   * field put it. Focus that lands outside the field, by the operator's hand or
   * the card's own return, stays where it landed.
   */
  const asked = ref(false)
  let frame = 0
  /** Where the field last gave focus on arrival, and until when it may still follow the request. */
  let arrived: { id: string; until: number } | null = null
  onScopeDispose(() => cancelAnimationFrame(frame))
  watch(
    input.focusRequest,
    (request) => {
      asked.value = Boolean(request)
    },
    { immediate: true },
  )
  /** What was asked for, else the target the camera stands on. */
  const arrival = () => input.arrivalId.value ?? input.anchorId.value

  async function giveOn(id: string, until: number): Promise<boolean> {
    placing = id
    if (!(await focusNode(id))) {
      placing = null
      return false
    }
    arrived = { id, until }
    return true
  }

  async function handOver(until: number) {
    const active = document.activeElement
    const lost = focusOnNothing()
    // The workspace can hand focus to the selected tab while its graph is loading.
    // Only that graph can accept the handoff, even with two visible panels.
    const panel = input.canvas.value?.closest('[data-workspace-panel]')
    const fromTab =
      panel?.id &&
      active?.matches('[aria-selected="true"]') &&
      active.getAttribute('aria-controls') === panel.id
    const returned = !lost && (fromTab || input.canvas.value?.contains(active))
    // Focus landed outside the field of its own: it stays there.
    if (!lost && !returned && !active?.closest('.overlay-host')) return
    const id = arrival()
    if ((lost || returned) && id !== null && (await giveOn(id, until))) return
    // Still inside the card that is closing, or the node not yet shown: wait.
    if (performance.now() < until) frame = requestAnimationFrame(() => void handOver(until))
  }

  watch([asked, input.fitted, input.placed], async () => {
    if (!asked.value || !input.fitted.value || arrival() === null) return
    asked.value = false
    arrived = null
    await nextTick()
    cancelAnimationFrame(frame)
    await handOver(performance.now() + HANDOVER_MS)
  })

  // What was asked for reached the field after focus did: focus follows it, unless the
  // operator has moved it since.
  watch(input.arrivalId, (id) => {
    const last = arrived
    if (!last || id === null || id === last.id) return
    if (performance.now() > last.until || document.activeElement !== nodeButton(last.id)) {
      arrived = null
      return
    }
    void giveOn(id, last.until)
  })

  return {
    focusNode,
    /** Whether the target with this id is the field's one Tab stop. */
    isTabStop: (id: string) => id === tabStop.value,
    onKeydown,
    onFocus,
    walkTo,
  }
}
