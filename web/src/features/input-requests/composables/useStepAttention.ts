import { watch } from 'vue'
import type { Ref } from 'vue'

import { useEventListener, useRafFn } from '@vueuse/core'

import { scrollerOf } from '@/features/input-requests/composables/useUncoveredFocus.ts'

import { strayThisPress } from '@/shared/ui/strayPress.ts'

/** The air kept between what sticks over the top of the panel and what stands under it. */
const CLEARANCE = 8

/** The share of a line's box under the baseline, where a task's number draws nothing. */
const DESCENT = 0.2

/** Leave the warning and the first affected task's number above the answers. On a short
 * screen let the title scroll behind the reference, then the whole head if even the
 * reference row leaves no room. The full title stays at the start of the question.
 *
 * With the head gone nothing sticks over the list, so the air kept under it goes to the two as
 * well, down to the last pixel of the number's digits. A screen with no room for them even then keeps
 * the list as tall as they are: the answers stand in view, and the warning is a scroll of the panel
 * away, where a list of no height showed it nowhere. */
function releaseTitle(root: HTMLElement, list: HTMLElement, free: number) {
  const first = list.querySelector('.request-cancel-ref')
  const head = root.querySelector<HTMLElement>('.request-header')
  const line = head?.querySelector('.request-header-line')
  if (!first || !head || !line) return null
  const number = first.getBoundingClientRect()
  const needed = number.bottom - list.getBoundingClientRect().top + list.scrollTop
  if (Math.floor(free) >= needed) return null
  const whole = head.getBoundingClientRect().height
  const title = whole - line.getBoundingClientRect().height
  const released = Math.floor(free + title) >= needed ? title : whole
  const room = free + released
  const height = room < needed && released === whole ? Math.min(room + CLEARANCE, needed) : room
  head.style.setProperty('--step-title-scroll', `${released}px`)
  return {
    height: height < needed - Math.max(1, DESCENT * number.height) ? Math.ceil(needed) : height,
    reset: () => head.style.removeProperty('--step-title-scroll'),
  }
}

/**
 * How long the step of declining stands.
 *
 * While it stands, the place of Send declines for good at one press, so it lasts no longer than
 * the attention it was asked with. A press or focus landing outside its question ends it, which
 * also leaves a page with one step at most.
 *
 * That alone would let it outlast a pointer that merely went elsewhere, or a step taken with
 * the keys, and a question folding above could then bring that place under the pointer. So it
 * also holds only while its buttons stand where the press left them, whatever moves them: a
 * read, a scroll, a resize. They are compared on each frame, only while a step stands, and what
 * the pointer does or what is under it plays no part.
 *
 * A frame comes only after the page has changed, and a press can land in between. So they are
 * compared again when a press goes down, and one that finds them moved ends the step there; if
 * it went down on them, it was aimed at where they stood before, and it reaches neither, or
 * the place of Send would send what the form holds. A key on a button in focus aims at
 * nothing and is left to the frame.
 *
 * A step that ended stays ended, so it cannot come back with a later deadline or a read.
 *
 * What the screen moved before the step began is not the reader's: the list of work a refused
 * answer would cancel comes over the buttons as its asking stands again, and on a phone it pushed
 * them past the fold, so the press that scrolled to them ended the step it was meant to confirm.
 * So the step brings its buttons into view, by no more than it takes, before it takes their
 * place; a scroll the reader makes after that still moves them, and ends it.
 *
 * What came over the buttons may be taller than the panel, and then bringing them into view took
 * its first line, where focus is, past the top. So first what stands over them and scrolls inside
 * itself (`data-step-room`) is held to the room the panel leaves above them, under what sticks to
 * its top (`data-stuck-edge="start"`): its height is the panel's room (`--step-room`), and both its
 * first line and the buttons stand in view. Scrolling inside it moves no button.
 */
export function useStepAttention(
  question: Readonly<Ref<HTMLElement | null>>,
  standing: Readonly<Ref<boolean>>,
  end: () => void,
) {
  useEventListener(
    () => (standing.value ? document : null),
    ['pointerdown', 'focusin'],
    (event: Event) => {
      if (!question.value?.contains(event.target as Node)) end()
    },
    { capture: true },
  )
  const actions = () => question.value?.querySelector('.request-actions')
  const place = () => actions()?.getBoundingClientRect()
  function fitRoom() {
    const root = question.value
    const room = root?.querySelector<HTMLElement>('[data-step-room]')
    const buttons = actions()
    const scroller = room ? scrollerOf(room) : null
    if (!root || !room || !buttons || !scroller) return null
    const stuck = [...root.querySelectorAll('[data-stuck-edge="start"]')]
      .filter((edge) => !edge.contains(room))
      .reduce((sum, edge) => sum + edge.getBoundingClientRect().height, 0)
    const below = buttons.getBoundingClientRect().bottom - room.getBoundingClientRect().bottom
    // scrollIntoView leaves both insets below the buttons for their focus ring.
    // Without that room, returning to the list scrolls the panel and cancels the confirmation.
    const inset =
      (Number.parseFloat(getComputedStyle(scroller).scrollPaddingBottom) || 0) +
      (Number.parseFloat(getComputedStyle(buttons).scrollMarginBottom) || 0)
    const free = scroller.clientHeight - stuck - below - inset - CLEARANCE
    // Measure the first reference at the final text width. Adding a scrollbar can wrap
    // the warning onto another line even on a list that only just misses fitting it.
    const fit = (height: number) =>
      room.style.setProperty('--step-room', `${Math.max(0, Math.floor(height))}px`)
    fit(free)
    const title = releaseTitle(root, room, free)
    if (!title) return null
    fit(title.height)
    return title.reset
  }
  let left = place()
  const moved = () => {
    const now = place()
    return now?.x !== left?.x || now?.y !== left?.y
  }
  useEventListener(
    () => (standing.value ? document : null),
    'pointerdown',
    (event: PointerEvent) => {
      if (!moved()) return
      end()
      if (actions()?.contains(event.target as Node)) strayThisPress()
    },
    { capture: true },
  )
  const { pause, resume } = useRafFn(
    () => {
      if (moved()) end()
    },
    { immediate: false },
  )
  watch(
    standing,
    (up, _, onCleanup) => {
      if (up) {
        const restore = fitRoom()
        if (restore) onCleanup(restore)
        actions()?.scrollIntoView?.({ block: 'nearest', inline: 'nearest', behavior: 'instant' })
        left = place()
        resume()
      } else {
        pause()
        end()
      }
    },
    { flush: 'post' },
  )
}
