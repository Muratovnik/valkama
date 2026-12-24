/**
 * Whether the interface may still move focus where an action of the person's lands.
 *
 * An action that waits on the server ends after a round trip, and by then the person may have
 * gone on: into a field to type, to another control. The landing would take them out of it.
 * So the right to move focus is given as the action begins (`grantFocus`) and is gone once the
 * person moves focus themselves: focus comes to an element after a press or a key that came
 * after the right was given. A key or a press that moves nothing leaves it standing, and so
 * does focus falling to the page because what held it went or was disabled: with focus on
 * nothing, a landing takes it from nobody, so it needs no right.
 *
 * The interface's own moves are not the person's. Those that go through `take` are known as
 * such; any other that follows no input since the right was given is told apart by that, a
 * form closing or a drawer opening on its own included. The record of input is `pressFocus`'s.
 */
import { moveFocus } from '@/shared/lib/moveFocus.ts'
import { inputCount, recordInput } from '@/shared/lib/pressFocus.ts'
import { placeFocus } from '@/shared/lib/scriptedFocus.ts'

/** The place focus stands on until something has a better one (`standIn`). */
let provisional: Element | null = null

/**
 * Whether focus on `element`, or a key pressed there, stands where the reader chose nothing: on
 * the page itself, what held focus gone or nothing having taken it yet. A control that was
 * disabled under focus counts as gone: the browser drops focus from it only when it next draws
 * the page, and until then it holds a focus nothing can use. So does a place that stands in for
 * what went (`standIn`): nobody chose it, and a landing may take focus from it.
 */
export const isNoPlace = (element: Element | null): boolean =>
  element === null ||
  element === document.body ||
  element === provisional ||
  element.matches(':disabled')

export const focusOnNothing = (): boolean => isNoPlace(document.activeElement)

/** The count of input when focus last came to an element by the person's hand, so far as told. */
let movedAt = 0
/** A move of the interface's own is under way. */
let moving = false
let listening = false

function listen() {
  if (listening) return
  listening = true
  recordInput()
  document.addEventListener(
    'focusin',
    () => {
      if (!moving) movedAt = inputCount()
    },
    { capture: true },
  )
}

/** A move of the interface's own, never taken for the person's. */
function byItself(move: () => void) {
  moving = true
  try {
    move()
  } finally {
    moving = false
  }
}

/** A view in whole: a tab's panel, a dialog, the workspace. */
const VIEW = 'main, dialog, [role="tabpanel"], [role="dialog"], #main-content'

/** Whether a ring round `place` says where the reader is: it is no whole view, and not cut. */
function ringTells(place: HTMLElement) {
  const { bottom, left, right, top } = place.getBoundingClientRect()
  const { clientHeight, clientWidth } = document.documentElement
  return (
    !place.matches(VIEW) && top >= 0 && left >= 0 && bottom <= clientHeight && right <= clientWidth
  )
}

/**
 * Puts focus on `place` for what held it and went (`keepFocus`), until the reader moves on or a
 * landing takes it. A part of a page takes no focus of its own, so it does for as long as this
 * lasts, and is no stop of the Tab order. It is ringed as any landing is where the ring tells
 * something: not round a whole view, nor round a part that runs past the window.
 */
export function standIn(place: HTMLElement): void {
  const lent = !place.hasAttribute('tabindex') && place.tabIndex < 0
  if (lent) {
    place.tabIndex = -1
    // A ring round what is no control stands clear of its words (DESIGN.md, «Accessibility»).
    place.classList.add('focus-landing')
  }
  provisional = place
  byItself(() => {
    if (ringTells(place)) moveFocus(place, { preventScroll: true })
    else placeFocus(place, { preventScroll: true, focusVisible: false })
  })
  const over = () => {
    provisional = null
    if (!lent) return
    place.removeAttribute('tabindex')
    place.classList.remove('focus-landing')
  }
  if (document.activeElement === place) place.addEventListener('blur', over, { once: true })
  else over()
}

/** Gives focus back to the control that held it before a wait disabled it. */
export const giveBack = (control: HTMLElement | SVGElement): void =>
  byItself(() => moveFocus(control))

export interface FocusRight {
  /** What follows answers no input that came before now: the right counts from here. */
  forgetInput(): void
  /** The action has landed, or has nothing left to land on. */
  spend(): void
  /** Moves focus if the right still stands or nothing holds focus; the right outlasts it. */
  take(move: () => void): void
}

function right(held: boolean): FocusRight {
  let since = inputCount()
  const stands = () => {
    if (held && movedAt > since) held = false
    return held
  }
  return {
    take(move) {
      if (!stands() && !focusOnNothing()) return
      byItself(move)
    },
    spend() {
      held = false
    },
    forgetInput() {
      stands()
      since = inputCount()
    },
  }
}

/** The right of an action that begins now, in answer to the person. */
export function grantFocus(): FocusRight {
  listen()
  return right(true)
}

/** No right at all: a move under it only fills a focus nothing holds. */
export const NO_FOCUS_RIGHT: FocusRight = right(false)

/**
 * The right of one owner's latest action: a new action replaces the right of the one before,
 * which has nothing left to land on once the person has asked for something else.
 */
export function latestFocusRight() {
  let current = NO_FOCUS_RIGHT
  return {
    give() {
      current = grantFocus()
    },
    forgetInput: () => current.forgetInput(),
    spend: () => current.spend(),
    take: (move: () => void) => current.take(move),
  }
}
