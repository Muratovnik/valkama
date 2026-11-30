/**
 * A pan leaves the keyboard's focus where it stood; a press on the ground that stays a press
 * still moves it, as before.
 *
 * The browser moves the focus at the press itself, before a press is known to be a pan: to the
 * nearest element round it that takes the focus, the module's stage. Vue Flow's zoom (d3-zoom)
 * takes the press for a pan and stops it going further, but leaves the browser its default,
 * so every drag took the focus off the card the keyboard stood on, and its lit lineage and its
 * labels at the field's edge with it. So the press a pan starts on (`onMoveStart`) keeps its
 * default here, and the focus moves only once the press is let go no further than a press may
 * slip: the zoom swallows the click a pan ends in (`pane-click-distance`), and lets through the
 * click of a press that stayed one, which moves the focus where the browser would have at the
 * press. That click is seen before any other on the field, a line's (`useGraphLineJump`) and a
 * far frame's ground (`useGraphGroundTap`) included, so a press that finds either moves the
 * focus as before: set this up first.
 *
 * Only a mouse's press keeps its default: a finger's tap gets no press of the mouse's until it
 * is let go, and the zoom does not take that one, so the browser places the focus as before.
 */
import type { MaybeRefOrGetter } from 'vue'

import { useVueFlow } from '@vue-flow/core'
import { useEventListener } from '@vueuse/core'

/** What takes the focus at a press: the nearest of these round what was pressed. */
const TAKES_FOCUS = 'a[href], button, input, select, textarea, [tabindex], [contenteditable]'

export function useGraphPanFocus(field: MaybeRefOrGetter<HTMLElement | null>, flowId: string) {
  const { onMoveStart } = useVueFlow({ id: flowId })
  /** What the press the zoom took went down on, until the click it ends in or the next press. */
  let pressed: Element | null = null

  useEventListener(field, 'pointerdown', () => (pressed = null), { capture: true, passive: true })

  onMoveStart(({ event }) => {
    const press = 'sourceEvent' in event ? event.sourceEvent : null
    if (!(press instanceof MouseEvent) || press.type !== 'mousedown') return
    press.preventDefault()
    pressed = press.target instanceof Element ? press.target : null
  })

  useEventListener(
    field,
    'click',
    (event: MouseEvent) => {
      const from = pressed
      pressed = null
      // A click the keyboard sent carries no press.
      if (!from || event.detail === 0) return
      const taker = from.closest<HTMLElement>(TAKES_FOCUS)
      if (taker) taker.focus({ preventScroll: true })
      else if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
    },
    { capture: true, passive: true },
  )
}
