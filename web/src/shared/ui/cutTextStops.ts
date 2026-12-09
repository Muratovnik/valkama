/**
 * A text that is no control, reached from the keyboard: the one rule for every such text whose
 * hint says what the screen does not show of it.
 *
 * A text whose hint says its cut words whole (`v-tooltip.clipped`, or a detail with `words`) and
 * which is no control — nothing presses it, it holds no control and stands in none — is a stop of
 * the keyboard's walk while it is cut, so focus a key brings shows its whole words at once, as a
 * control's are shown (`hintManager.ts`); whole, it is none. Cut is what the hints already measure
 * (`textIsClipped`), read as the stop is settled. A text whose detail always shows (`detail`, not
 * one held back until its element is cut) says what is nowhere on the screen, a whole id, a date or
 * how a figure is counted, and is a stop always, however wide its words stand. A name that is a
 * control is reached as that control, one in a list, a tree or a table its keys walk as that row or
 * cell, and one in a control's `<label>` as that control, whose focus shows the cut words it holds
 * (`focusAnchorOf`): a stop of its own there would be a second stop for one control, and in a
 * composite would break the one stop it is. Both read what a control is from one list
 * (`controlParts.ts`).
 *
 * Texts that repeat, a row each, are one stop for the list that holds them, which declares itself
 * a walk (`data-hint-walk`): the arrows, Home and End walk its texts in reading order and stop at
 * its ends, as a list's rows do (`useListKeys`), and Tab lands on the text last walked to while it
 * is still one, else on the first. A walk inside a walk is a part of it, so a list's rows that each
 * hold a line of figures walk as one. A text in a table's row that no walk holds is the row's and
 * never a stop of its own: an agent's four dates were four stops, forty on a task of ten agents.
 *
 * The stops are settled as each Tab is pressed, either way, before the browser picks where focus
 * goes, so they are right for the width the page has then. A press of the pointer ends the walk and
 * takes them away before the browser gives anything focus, so a press focuses what it focused
 * before: a text that took focus from a press stood between the press and the ancestor that held
 * focus. A stop focus stands on stays one until focus leaves it or a press lands on it: taken away
 * under focus, as a width that leaves its words whole would, it dropped focus to the page.
 *
 * A stop gains no role, name or description: a reader is told its words by the words themselves,
 * whole in the page however the screen cuts them, and hears them once, on the stop as in reading.
 */
import { onScopeDispose } from 'vue'

import { walkFocus } from '@/shared/lib/moveFocus.ts'
import { CONTROL, FOCUSABLE } from '@/shared/ui/controlParts.ts'
import { saysCutWords, textIsClipped, tooltipOf } from '@/shared/ui/tooltipAnchors.ts'

/** The keyboard walks the page: from a Tab to the next press of the pointer. */
let walking = false

/** The text each walk last stood on, which Tab comes back to while it is still one of its own. */
const walkedTo = new WeakMap<HTMLElement, HTMLElement>()

const WALK = '[data-hint-walk]'

/**
 * Whether the element is a control, holds one, or stands in one or in what hides it: its words
 * are reached as that control's, or not at all, and never as a stop of their own.
 */
const isControlText = (element: HTMLElement) =>
  element.matches(FOCUSABLE) ||
  element.closest('[aria-hidden="true"], [inert]') !== null ||
  element.parentElement?.closest(CONTROL) != null ||
  element.querySelector(FOCUSABLE) !== null

/** Whether the element's hint is a detail that always shows, which no width makes whole. */
function saysDetail(element: HTMLElement) {
  const tooltip = tooltipOf(element)
  return tooltip?.kind === 'detail' && !tooltip.clipped
}

/** The outermost walk the element stands in, or null. */
function walkOf(element: HTMLElement): HTMLElement | null {
  let walk: HTMLElement | null = null
  for (let at = element.parentElement?.closest<HTMLElement>(WALK); at;)
    [walk, at] = [at, at.parentElement?.closest<HTMLElement>(WALK)]
  return walk
}

/** Whether the element shows on the page now, which a stop Tab can land on must. */
const shows = (element: HTMLElement) => element.checkVisibility?.() ?? true

/**
 * Whether the element is a stop now: the walk goes on, it is no control, and its hint says what the
 * screen does not show of it — a detail always, outside a table's row a walk does not hold, and its
 * cut words while they are cut.
 */
function wanted(element: HTMLElement) {
  if (!walking || isControlText(element)) return false
  if (saysDetail(element) && (walkOf(element) !== null || element.closest('tr') === null))
    return true
  return saysCutWords(element) && textIsClipped(element)
}

function stopAs(element: HTMLElement, tabIndex: 0 | -1) {
  element.dataset.tooltipStop = ''
  element.tabIndex = tabIndex
}

function unstop(element: HTMLElement) {
  delete element.dataset.tooltipStop
  element.removeAttribute('tabindex')
}

/**
 * A stop of its own, or a text a walk holds, which the walk settles with its other texts; a stop
 * focus stands on stays one.
 */
function settleStop(element: HTMLElement, walks?: Set<HTMLElement>) {
  const stop = element.dataset.tooltipStop !== undefined
  const walk = walkOf(element)
  if (walk && (wanted(element) || (stop && element === document.activeElement))) {
    walks?.add(walk)
    return
  }
  if (stop && element === document.activeElement) return
  if (wanted(element)) stopAs(element, 0)
  else if (stop) unstop(element)
}

/** The texts of `walk` that are stops now, in reading order, with the one focus stands on. */
const textsOf = (walk: HTMLElement) =>
  [...walk.querySelectorAll<HTMLElement>('[data-tooltip], [data-tooltip-stop]')].filter(
    (element) =>
      walkOf(element) === walk &&
      (wanted(element) ||
        (element.dataset.tooltipStop !== undefined && element === document.activeElement)),
  )

/**
 * The walk's texts as stops, Tab landing on one: the text focus stands on, the text last walked to
 * while it is one, else the first that shows. A text that is one no more stops being one.
 */
function settleWalk(walk: HTMLElement) {
  const texts = textsOf(walk)
  const focused = texts.find((text) => text === document.activeElement)
  const last = walkedTo.get(walk)
  const landing =
    focused ??
    (last && texts.includes(last) && shows(last) ? last : undefined) ??
    texts.find((text) => shows(text))
  for (const text of texts) stopAs(text, text === landing ? 0 : -1)
  for (const stop of walk.querySelectorAll<HTMLElement>('[data-tooltip-stop]'))
    if (walkOf(stop) === walk && !texts.includes(stop)) unstop(stop)
}

/** Every hinted element, and every stop, whose hint may have gone since it became one. */
function settleStops() {
  const walks = new Set<HTMLElement>()
  for (const element of document.querySelectorAll<HTMLElement>(
    '[data-tooltip], [data-tooltip-stop]',
  ))
    settleStop(element, walks)
  for (const walk of walks) settleWalk(walk)
}

/** A Tab, either way, about to move focus. */
function walked(event: KeyboardEvent) {
  if (event.key !== 'Tab' || event.altKey || event.ctrlKey || event.metaKey) return
  walking = true
  settleStops()
}

/** A press, on a stop focus stands on too: what it presses takes focus as it did before. */
function pressed(event: Event) {
  const on = event.target instanceof Element ? event.target.closest('[data-tooltip-stop]') : null
  if (on instanceof HTMLElement) unstop(on)
  if (!walking) return
  walking = false
  settleStops()
}

function left(event: FocusEvent) {
  const { target } = event
  if (!(target instanceof HTMLElement) || target.dataset.tooltipStop === undefined) return
  const walk = walkOf(target)
  if (walk) settleWalk(walk)
  else settleStop(target)
}

/** Where a key moves focus among `count` texts from `at`; undefined for a key a walk leaves. */
function stepOf(key: string, at: number, count: number): number | undefined {
  const to = {
    ArrowDown: at + 1,
    ArrowRight: at + 1,
    ArrowUp: at - 1,
    ArrowLeft: at - 1,
    End: count - 1,
    Home: 0,
  }[key]
  return to === undefined ? undefined : Math.min(Math.max(to, 0), count - 1)
}

/** A key on a text a walk holds: the arrows, Home and End move along the walk's texts. */
function moved(event: KeyboardEvent) {
  if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey)
    return
  const { target } = event
  if (!(target instanceof HTMLElement) || target.dataset.tooltipStop === undefined) return
  const walk = walkOf(target)
  if (!walk) return
  const texts = textsOf(walk).filter((text) => text === target || shows(text))
  const at = texts.indexOf(target)
  const to = at < 0 ? undefined : stepOf(event.key, at, texts.length)
  if (to === undefined) return
  event.preventDefault()
  const next = texts[to]
  if (!next || next === target) return
  walkedTo.set(walk, next)
  for (const text of texts) stopAs(text, text === next ? 0 : -1)
  walkFocus(next)
}

/** A text a walk holds took focus, from a key or Tab: the next Tab comes back to it. */
function entered(event: FocusEvent) {
  const { target } = event
  if (!(target instanceof HTMLElement) || target.dataset.tooltipStop === undefined) return
  const walk = walkOf(target)
  if (walk) walkedTo.set(walk, target)
}

/**
 * Settles the stops for the life of the calling component, the window's one hint host. A Tab is
 * heard as it goes down to the page, so what answers it there, as a drawer's ends sending focus
 * round, finds the stops settled; a walk's keys are heard as they come back up, after anything in
 * the page that answers them.
 */
export function useCutTextStops() {
  const listening = new AbortController()
  const heard = { capture: true, signal: listening.signal }
  document.addEventListener('keydown', walked, heard)
  document.addEventListener('keydown', moved, { signal: listening.signal })
  document.addEventListener('pointerdown', pressed, heard)
  document.addEventListener('focusin', entered, heard)
  document.addEventListener('focusout', left, heard)
  onScopeDispose(() => {
    listening.abort()
    walking = false
    settleStops()
  })
}
