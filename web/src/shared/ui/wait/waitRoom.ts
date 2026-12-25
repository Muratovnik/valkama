/**
 * The room a place keeps while what it holds is read: as tall as it stood here the last time, so
 * what stands under it waits where it will stand. Without it a page of several lists, each read on
 * its own, moved the lists below with every answer that came.
 *
 * The heights are kept on this device by the place's name, with the width they were taken at: at
 * another width the rows wrap otherwise and the height says nothing, so the place then waits as
 * tall as its outline. It is a guess about the size and nothing else, so storage that is missing or
 * refuses costs only the guess.
 */
import type { ObjectDirective } from 'vue'

import { useDebounceFn } from '@vueuse/core'

interface WaitRoom {
  name: string
  waiting: boolean
}

type Size = readonly [width: number, height: number]

const STORAGE_KEY = 'valkama-wait-rooms'
/** How long a place's size stays as it is before it is written down. */
const SETTLED_MS = 500

const isSize = (value: unknown): value is Size =>
  Array.isArray(value) && value.length === 2 && value.every((side) => Number.isFinite(side))

let kept: Map<string, Size> | undefined
function sizes() {
  if (kept) return kept
  kept = new Map()
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}')
    for (const [name, size] of Object.entries(stored ?? {})) if (isSize(size)) kept.set(name, size)
  } catch {
    // What cannot be read is a guess the place does without.
  }
  return kept
}
const write = useDebounceFn(() => {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(Object.fromEntries(sizes())))
  } catch {
    // Storage that refuses the write keeps the sizes for as long as the page.
  }
}, SETTLED_MS)

const places = new WeakMap<Element, WaitRoom>()
let observer: ResizeObserver | undefined

/**
 * Gives a waiting place its room. A place on a page not shown yet has no width to compare, so it
 * takes the room on trust and is compared when the page is shown (`measured`).
 */
function keepRoom(element: HTMLElement, name: string, width: number) {
  const [last, height] = sizes().get(name) ?? []
  if (last && (!width || last === Math.round(width)))
    element.style.setProperty('block-size', `${height}px`)
  else element.style.removeProperty('block-size')
}

function measured(entries: readonly ResizeObserverEntry[]) {
  for (const { target } of entries) {
    const place = places.get(target)
    const { width, height } = target.getBoundingClientRect()
    // A page put away has no size, and says nothing of the one it will have.
    if (!place || !width) continue
    if (place.waiting) {
      observer?.unobserve(target)
      keepRoom(target as HTMLElement, place.name, width)
    } else sizes().set(place.name, [Math.round(width), Math.round(height)])
  }
  void write()
}

function settle(element: HTMLElement, place: WaitRoom) {
  if (typeof ResizeObserver === 'undefined') return
  observer ??= new ResizeObserver(measured)
  places.set(element, place)
  if (place.waiting) keepRoom(element, place.name, element.getBoundingClientRect().width)
  else element.style.removeProperty('block-size')
  observer.observe(element)
}

export const vWaitRoom: ObjectDirective<HTMLElement, WaitRoom> = {
  mounted: (element, { value }) => settle(element, value),
  updated(element, { value, oldValue }) {
    if (value.name !== oldValue?.name || value.waiting !== oldValue.waiting) settle(element, value)
  },
  beforeUnmount: (element) => observer?.unobserve(element),
}
