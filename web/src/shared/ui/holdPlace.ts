/**
 * Keeps a switch where it was pressed when what it changes gets shorter. A page scrolled down to a
 * switch had nothing left to scroll once the new list was shorter than the old one, so the browser
 * moved the page back and the switch left from under the pointer that had just pressed it.
 *
 * It stands on the part of the page that changes, the switch in it, with the switch's own value:
 * as the value changes, the part is given the height that lets the page stay where it is, before
 * anything in it is redrawn. The empty room is under what is on show and goes as the reader
 * scrolls back up.
 */
import type { DirectiveBinding, ObjectDirective } from 'vue'

import { scrollBox } from '@/shared/lib/scrollBox.ts'

interface Hold {
  /** How far down the page stood as the switch was pressed. */
  at: number
  box: Element
  /** Ends listening to the page's scroll. */
  heard: AbortController
}

const holds = new WeakMap<HTMLElement, Hold>()

function release(element: HTMLElement) {
  holds.get(element)?.heard.abort()
  holds.delete(element)
  element.style.removeProperty('min-block-size')
}

const stand = (element: HTMLElement, height: number) =>
  element.style.setProperty('min-block-size', `${height}px`)

/** Before the redraw: the part keeps its height, so the page has nothing to move for. */
function hold(element: HTMLElement) {
  const box = scrollBox(element, true) ?? document.scrollingElement
  const at = box?.scrollTop
  if (!box || !at) {
    release(element)
    return
  }
  holds.get(element)?.heard.abort()
  holds.set(element, { box, at, heard: new AbortController() })
  stand(element, element.getBoundingClientRect().height)
}

/** After it: the part keeps no more than the page needs to stay, and less as it is scrolled up. */
function fit(element: HTMLElement) {
  const held = holds.get(element)
  if (!held) return
  const { at, box, heard } = held
  const lack = () => at + box.clientHeight - box.scrollHeight
  element.style.removeProperty('min-block-size')
  if (lack() <= 0) {
    release(element)
    return
  }
  let height = element.getBoundingClientRect().height + lack()
  stand(element, height)
  // A page shorter than its window says it is as tall, so what it lacked shows only now.
  height += lack()
  stand(element, height)
  box.scrollTop = at
  const shrink = () => {
    height -= box.scrollHeight - box.clientHeight - box.scrollTop
    if (height > 0) stand(element, height)
    else release(element)
  }
  // The page's own scroll is heard at the window.
  const source = box === document.scrollingElement ? window : box
  source.addEventListener('scroll', shrink, { passive: true, signal: heard.signal })
}

const changed = ({ value, oldValue }: DirectiveBinding<string>) => value !== oldValue

export const vHoldPlace: ObjectDirective<HTMLElement, string> = {
  beforeUpdate(element, binding) {
    if (changed(binding)) hold(element)
  },
  updated(element, binding) {
    if (changed(binding)) fit(element)
  },
  beforeUnmount: release,
}
