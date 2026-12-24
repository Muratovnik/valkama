/**
 * How wide the graph section's own scrollbar stands, written on the section (this component's
 * root, `GraphView`) as `--graph-gutter`.
 *
 * A window too short for the field's floor scrolls the section, and a classic scrollbar takes its
 * width from the section's inside: at 1280×400 the bar and the canvas stopped 10px short of the
 * workspace's head. The section reaches past its edge by that width, so they keep the head's
 * edge. An overlay scrollbar takes nothing, and the section then reaches no further: a stylesheet
 * cannot read which kind the browser draws, and a fixed `--size-scrollbar` would stand a phone's
 * bar 10px past the head.
 *
 * The bar is watched rather than the section, being as wide as the section's inside, and the
 * width is written in the next frame: written while the observer answers, it resized what the
 * observer had just read, and the browser reported a loop of undelivered notifications.
 */
import { onScopeDispose } from 'vue'

import { unrefElement, useCurrentElement, useResizeObserver } from '@vueuse/core'
import type { MaybeComputedElementRef } from '@vueuse/core'

export function useGraphSectionGutter(bar: MaybeComputedElementRef) {
  const section = useCurrentElement<HTMLElement>()
  let frame = 0
  function write() {
    const { value: element } = section
    if (!(element instanceof HTMLElement)) return
    // The section draws no border, so what it holds back of its own width is the scrollbar.
    element.style.setProperty('--graph-gutter', `${element.offsetWidth - element.clientWidth}px`)
  }
  useResizeObserver(
    () => unrefElement(bar),
    () => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(write)
    },
  )
  onScopeDispose(() => cancelAnimationFrame(frame))
}
