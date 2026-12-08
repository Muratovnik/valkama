import { shallowRef } from 'vue'
import type { ObjectDirective } from 'vue'

import { overlayAllowsPagePointer } from '@/shared/ui/overlayStack.ts'

const targets = new Set<HTMLElement>()
const clip = shallowRef<string>()
let observer: ResizeObserver | undefined
let queued = false

function measure() {
  queued = false
  const holes: string[] = []
  for (const target of targets) {
    const { left, top, right, bottom } = target.getBoundingClientRect()
    if (left >= right || top >= bottom) continue
    const start = `${left}px ${top}px`
    holes.push(
      `${start}, ${right}px ${top}px, ${right}px ${bottom}px, ${left}px ${bottom}px, ${start}, 0 0`,
    )
  }
  clip.value = holes.length
    ? `polygon(evenodd, 0 0, 100% 0, 100% 100%, 0 100%, 0 0, ${holes.join(', ')})`
    : undefined
}

function scheduleMeasurement() {
  if (queued) return
  queued = true
  queueMicrotask(measure)
}

function keepDrawerFocus(event: MouseEvent) {
  if (overlayAllowsPagePointer()) event.preventDefault()
}

function watchTarget(element: HTMLElement, enabled: boolean) {
  if (!enabled && !targets.has(element)) return
  if (enabled && !targets.has(element)) {
    if (!targets.size) {
      if (typeof ResizeObserver !== 'undefined') observer = new ResizeObserver(measure)
      window.addEventListener('resize', scheduleMeasurement)
    }
    targets.add(element)
    observer?.observe(element)
    element.addEventListener('mousedown', keepDrawerFocus)
  } else if (!enabled && targets.delete(element)) {
    observer?.unobserve(element)
    element.removeEventListener('mousedown', keepDrawerFocus)
    if (!targets.size) {
      observer?.disconnect()
      observer = undefined
      window.removeEventListener('resize', scheduleMeasurement)
    }
  }
  scheduleMeasurement()
}

/** Leave the original control visible and clickable through an opted-in drawer's scrim. */
export const vScrimOpening: ObjectDirective<HTMLElement, boolean | undefined> = {
  mounted: (element, { value }) => watchTarget(element, value !== false),
  updated: (element, { value }) => watchTarget(element, value !== false),
  unmounted: (element) => watchTarget(element, false),
}

export const scrimClip = () => clip.value
