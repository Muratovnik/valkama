/**
 * A cut text as a component spec lays it out: jsdom lays out nothing, so a box says it is cut
 * (`overflowing`) and its text's line is as wide as the box says (`layOutLines`), and a host
 * mounts a template under `v-tooltip` with reactive state.
 */
import { defineComponent, ref } from 'vue'

import { mount } from '@vue/test-utils'
import { vi } from 'vitest'

import { vTooltip } from '@/shared/ui/tooltipAnchors.ts'

/** Mounts `template` under `v-tooltip`, its state each a ref the test may change. */
export function host(template: string, state: Record<string, unknown> = {}) {
  const values = Object.fromEntries(Object.entries(state).map(([key, value]) => [key, ref(value)]))
  const wrapper = mount(
    defineComponent({ directives: { tooltip: vTooltip }, setup: () => values, template }),
    { attachTo: document.body },
  )
  return { values, wrapper }
}

/**
 * A box that holds more than it shows, as a browser would measure it: 100px wide and 200px of
 * what it holds, of which its text is laid out `text` pixels wide from its start.
 */
export function overflowing(element: HTMLElement, text = 200, held = 200) {
  element.style.overflowX = 'hidden'
  Object.defineProperty(element, 'scrollWidth', { value: held })
  Object.defineProperty(element, 'clientWidth', { value: 100 })
  element.getBoundingClientRect = () => rect(100)
  element.dataset.textWidth = String(text)
}

/** A line's box from the left edge, `width` wide and one line tall. */
const rect = (width: number) =>
  ({ left: 0, right: width, top: 0, bottom: 16, width, height: 16, x: 0, y: 0 }) as DOMRect

/** A text's line laid out as wide as the box it stands in says (`overflowing`). */
export function layOutLines() {
  vi.spyOn(Range.prototype, 'getClientRects').mockImplementation(function laidOut(this: Range) {
    const box = this.startContainer.parentElement?.closest<HTMLElement>('[data-text-width]')
    return [rect(Number(box?.dataset.textWidth ?? 0))] as unknown as DOMRectList
  })
}
