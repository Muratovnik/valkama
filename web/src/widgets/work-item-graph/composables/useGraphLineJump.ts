/**
 * A click on a line takes the camera to the line's other end: the end farther from where the
 * camera looks (`farEnd`), brought into sight as the keyboard brings a target (`reveal`).
 *
 * A line takes no pointer itself. Vue Flow marks a line it lets the pointer find as one a
 * press on does not pan, and a field of many hundred lines the browser would hit-test on every
 * move of the pointer. So the line is found by its route instead, once, when a press is let go
 * (`lineAt`): within `LINE_REACH` pixels of the press on each side, whatever the zoom, so a
 * press beside a thin stroke finds it, and nothing is drawn for that reach. A finger gets half
 * the 44px target it gets on the field. A mouse gets less than half its 28px: round a busy card
 * the lines run so close that a reach that wide took the ground's clicks between them for lines.
 *
 * Only a press on ground that means nothing else can find a line: the field's, or a frame's
 * nearer in. A card and a header (`nopan`) are drawn over the lines and keep their press, and so
 * does the ground of a frame far out, which opens its goal (`GraphFrame`): there a header is a
 * few pixels, the frame is what the hand finds, and a reach of a few pixels covers a long way of
 * the field, where the lines run close. A press that slips further than a press may
 * (`PRESS_SLOP`) is a pan and finds nothing. A press that finds a line whose far end is out of
 * sight is the line's: the camera goes there, and a finger's tap the browser moved to a card
 * nearby stays the line's. That is why this listens before `useGraphGroundTap`, on the same
 * element: it must be set up before it. A press that finds a line whose far end is in sight
 * already would move nothing, so it is the ground's, as if no line were there.
 *
 * The camera jumps, as every camera move on the field does, so there is nothing to hold still
 * under `prefers-reduced-motion`.
 */
import type { MaybeRefOrGetter, Ref } from 'vue'

import { useVueFlow } from '@vue-flow/core'
import { useEventListener } from '@vueuse/core'

import { PRESS_SLOP } from '@/widgets/work-item-graph/utils/graphGeometry.ts'
import type { GraphLayout } from '@/widgets/work-item-graph/utils/graphLayout.ts'
import { farEnd, lineAt } from '@/widgets/work-item-graph/utils/graphLineReach.ts'
import type { Box } from '@/widgets/work-item-graph/utils/graphWalk.ts'

/** How far from its route a press finds a line, in pixels on the screen, by the pointer. */
const LINE_REACH = { fine: 6, touch: 22 } as const

/** The field's ground: Vue Flow's pane, but not a card or a header drawn on it. */
const PANE = '.vue-flow__pane'
const NO_PAN = '.nopan'
/** The ground of a frame far out, which opens its goal (`GraphFrame`). */
const GROUND_OPENS = '.graph-frame.ground-opens'

interface LineJumpInput {
  /** The element round the field: its presses reach here first. */
  field: MaybeRefOrGetter<HTMLElement | null>
  flowId: string
  placed: Ref<GraphLayout | null>
  /** Bring a box of the field into sight (`useGraphCamera`): whether the camera moves for it. */
  reveal: (box: Box) => boolean
}

/** Whether a press on `target` is on ground that means nothing else: the field's, or a frame's nearer in. */
function onGround(target: EventTarget | null): boolean {
  return (
    target instanceof Element &&
    Boolean(target.closest(PANE)) &&
    !target.closest(NO_PAN) &&
    !target.closest(GROUND_OPENS)
  )
}

export function useGraphLineJump(input: LineJumpInput) {
  const { dimensions, screenToFlowCoordinate, viewport } = useVueFlow({ id: input.flowId })
  /** The last press of the main button on the ground, and where it was let go. */
  let press: { id: number; touch: boolean; x: number; y: number } | null = null
  let release: { x: number; y: number } | null = null

  const listen = { capture: true, passive: true }
  useEventListener(
    input.field,
    'pointerdown',
    (event: PointerEvent) => {
      release = null
      press =
        event.button === 0 && onGround(event.target)
          ? {
              id: event.pointerId,
              touch: event.pointerType === 'touch',
              x: event.clientX,
              y: event.clientY,
            }
          : null
    },
    listen,
  )
  useEventListener(
    input.field,
    'pointerup',
    (event: PointerEvent) => {
      if (press?.id === event.pointerId) release = { x: event.clientX, y: event.clientY }
    },
    listen,
  )

  /** The line under a press, once it is let go no further than a press may slip. */
  function pressedLine() {
    const placed = input.placed.value
    if (!press || !release || !placed) return null
    if (Math.hypot(release.x - press.x, release.y - press.y) > PRESS_SLOP) return null
    const reach = (press.touch ? LINE_REACH.touch : LINE_REACH.fine) / viewport.value.zoom
    const line = lineAt(placed.edges, screenToFlowCoordinate(press), reach)
    return line ? { line, placed } : null
  }

  useEventListener(
    input.field,
    'click',
    (event: MouseEvent) => {
      // A click the keyboard sent carries no press.
      const found = event.detail === 0 ? null : pressedLine()
      press = null
      release = null
      if (!found) return
      const { x, y, zoom } = viewport.value
      const centre = {
        x: (dimensions.value.width / 2 - x) / zoom,
        y: (dimensions.value.height / 2 - y) / zoom,
      }
      const end = farEnd(found.placed, found.line, centre)
      // A far end in sight moves nothing: the click goes on to the ground.
      if (!end || !input.reveal(end)) return
      event.preventDefault()
      event.stopImmediatePropagation()
    },
    { capture: true },
  )
}
