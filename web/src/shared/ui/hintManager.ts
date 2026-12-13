/**
 * The window's one hint manager: which hover surface shows, against which element, and why.
 *
 * Every surface the pointer or the keyboard raises over an element goes through here, whatever
 * draws it. A kind (`HintKind`) says which element an event's target asks for and whether that
 * element's hint may show now; the surface of the kind draws `shownHint` against its anchor and
 * holds no state of its own. Its rules are one small state machine over the page's own events
 * rather than patches on the order of a popup library's:
 *
 * - The pointer, a mouse or a pen, shows a hint after `REST_MS` on its anchor. While a hint shows,
 *   and for `WARM_MS` after it closes, the next anchor's opens at once and the surface moves to
 *   it, so passing between neighbours never leaves a frame without one. The delay is one for every
 *   kind. An anchor whose target takes the pointer past what its hint speaks for
 *   (`HintKind.reaches`), as a board tile's open target stretched over the whole tile does past
 *   the title, is reached only there, asked again as the pointer moves within that target. A
 *   target that picks its anchor by where the pointer stands on it (`data-hint-pick`), as a step
 *   line's one layer over its field does among its readings, asks again at every move within it.
 * - When the pointer leaves the anchor the hint stays `GRACE_MS`, and for as long as the pointer is
 *   on the hint itself (`[data-hint-surface]`): a hint the pointer raised can be entered (WCAG 2.2,
 *   1.4.13). Another anchor takes over at once, but on the way to a hint that can be entered
 *   (`HintKind.reachable`, `hintWay.ts`): there what the pointer crosses takes over only once it
 *   stands still on it for `GRACE_MS`, or leaves the way. A surface that lets the pointer
 *   through, as one following the pointer along a chart does, is never entered, and goes after
 *   the same grace.
 *   One laid over its anchor (`HintKind.covers`), as a cut text's whole words are, lets the
 *   pointer and a press through to what it covers and is entered all the same: the pointer
 *   anywhere within it is on it, and what it presses there is what it covers.
 * - Focus a key brought (`:focus-visible` after a key, never after a press) shows its anchor's hint
 *   at once. Such a hint is read, never pressed: its surface lets a press through. A key that acts
 *   or dismisses (`ACTING_KEYS`) brings none: the focus the page moves in answer, into a layer it
 *   opened or back to the element a closed one came from, is the page's, and its hint would make
 *   the next Escape close the hint instead of the layer under it. Focus moving from the anchor
 *   into the shown surface, or within it, keeps it and asks for nothing else.
 * - Focus on an element that names its highlighted row (`aria-activedescendant`), as a search
 *   field over its list does, stands on that row (`focusAnchorOf`): a key that moves the highlight
 *   shows the new row's hint at once, as a key moving focus does, and the old row's goes. Focus
 *   arriving on it, a highlight the pointer moves, and one the page puts on arriving rows, after
 *   words typed or a key that opened the list again, show nothing and take the old row's hint down
 *   (`highlightWalk.ts`): the pointer's own hints are its own, and the list the page brought is its
 *   answer, as is focus after an acting key.
 * - Escape closes the hint and goes no further; with no hint up it is not touched. One focus raised
 *   stays closed while focus stays, until another key moves it, whatever a width does to its anchor.
 * - A press closes the hint. Resting on what was pressed brings none back; another anchor, or
 *   another part of an area (`HintKind.isArea`), asks again.
 * - A surface a reader works on (`HintKind.interactive`), as a card with controls and text to
 *   select is, stays for a press on it. While it holds itself up (`HintKind.holds`), as a
 *   selection being made or made on it does, neither the pointer leaving, a drag nor focus going
 *   elsewhere closes it; a press elsewhere, Escape and a scroll still do.
 * - A scroll of anything holding the anchor closes a hint the pointer raised, and when that scroll
 *   ends the anchor under the resting pointer asks again: a resting pointer points at whatever the
 *   scroll brought under it. A hint focus holds stays, since a Tab scrolls what it lands on into
 *   view.
 * - A finger shows none, and nor does a pointer with a button down: it is dragging.
 * - One surface shows at a time, and a surface claimed in `overlayStack` closes it (`hintPopups.ts`). An open menu,
 *   choice list or pinned help is a surface too (`underPopup`): while one is open, no hint of an
 *   element outside it shows, and one that shows goes as it opens; its own rows' hints speak.
 */
import { computed, onScopeDispose, shallowRef } from 'vue'

import { activeRowOf } from '@/shared/ui/controlParts.ts'
import { walkHighlight } from '@/shared/ui/highlightWalk.ts'
import type { HighlightWalk } from '@/shared/ui/highlightWalk.ts'
import { closeUnderPopups } from '@/shared/ui/hintPopups.ts'
import { crossesReach, reachedAt } from '@/shared/ui/hintReach.ts'
import { onWayTo } from '@/shared/ui/hintWay.ts'
import type { Point } from '@/shared/ui/hintWay.ts'
import { underPopup } from '@/shared/ui/overlayStack.ts'

/** How long the pointer rests on an anchor before its hint shows, in ms. */
const REST_MS = 500
/** How long after a hint closes the next one still opens at once, in ms. */
const WARM_MS = 300
/** How long a hint the pointer raised stays after the pointer leaves its anchor, in ms. */
const GRACE_MS = 120
/** Keys that act on what has focus or dismiss a layer, rather than move focus themselves. */
const ACTING_KEYS = new Set(['Enter', ' ', 'Escape'])

/** How one kind of hint finds its anchors. When any of them shows is the manager's. */
export interface HintKind {
  /** Whether its surface is worked on, not only read: a press on it keeps it. */
  interactive?: boolean
  /**
   * Whether the point stands within its shown surface, which lies over its anchor and lets the
   * pointer through to what it covers: no event says the pointer is on such a surface.
   */
  covers?: (x: number, y: number) => boolean
  /** The anchor focus on `target` asks for, or null. */
  focusedAnchor: (target: Element) => HTMLElement | null
  /** Whether its surface holds itself up now, against the pointer, a drag and focus leaving. */
  holds?: (anchor: HTMLElement) => boolean
  /** Whether the anchor speaks for an area, each part of which asks again after a press. */
  isArea: (anchor: HTMLElement) => boolean
  /** The anchor the pointer on `target`, standing at `at` where it moved to, asks for, or null. */
  pointedAnchor: (target: Element, at: Point | null) => HTMLElement | null
  /**
   * The box of its shown surface where the pointer can enter it from its anchor, or null where
   * it lets the pointer through: the pointer heading there keeps it over what lies between.
   */
  reachable?: () => DOMRect | null
  /**
   * Whether the pointer at the point reaches what the anchor's hint speaks for, where the target
   * the anchor was found from takes the pointer past it: asked as the pointer arrives and again as
   * it moves within that target (`hintReach.ts`). Without it the anchor is reached anywhere on it.
   */
  reaches?: (anchor: HTMLElement, x: number, y: number) => boolean
  /** Whether the anchor's hint may show now: asked as it would open. */
  shows: (anchor: HTMLElement) => boolean
}

/** What raised a hint: the pointer resting on its anchor, or focus a key brought there. */
type Raiser = 'pointer' | 'focus'

interface ShownHint {
  readonly anchor: HTMLElement
  readonly by: Raiser
  readonly kind: string
  /** It showed after the pointer's rest rather than at once, so its surface may settle in. */
  readonly rested: boolean
}

interface Asked {
  anchor: HTMLElement
  kind: string
}

const kinds = new Map<string, HintKind>()
const shown = shallowRef<ShownHint | null>(null)
/** The deepest element the pointer is on, and the one focus is on: where the reader stands. */
const pointed = shallowRef<Element | null>(null)
const focused = shallowRef<Element | null>(null)

/** The hint that shows now, if any: its kind's surface draws it. */
export const shownHint = computed(() => shown.value)
/**
 * Where the pointer is, until focus a key moves takes over; and where focus is. A surface marks
 * the part of its anchor the reader stands on from these.
 */
export const pointedPart = computed(() => pointed.value)
export const focusedPart = computed(() => focused.value)

/** The anchor the pointer is on, as its kind found it, and the element it was found from. */
let hovered: Asked | null = null
let lastTarget: Element | null = null
/** The pointer is on the shown hint itself. */
let onSurface = false
/** It is there within a surface laid over its anchor (`HintKind.covers`), on what that covers. */
let covering = false
/** The anchor waiting out `REST_MS` under the pointer. */
let pending: Asked | null = null
let restTimer: ReturnType<typeof setTimeout> | undefined
let graceTimer: ReturnType<typeof setTimeout> | undefined
/** Runs for `WARM_MS` after a hint closes: while it does, the next one opens at once. */
let coolTimer: ReturnType<typeof setTimeout> | undefined
/** What a press or Escape closed under the pointer: it stays closed while the pointer rests there. */
let dismissed: { anchor: HTMLElement; part: Element | null } | null = null
/** A key that moves focus, not a press, was the last input: focus that moves is the reader's. */
let keyed = false
/** Who moves the highlight of the row focus stands on, while the listeners run. */
let walk: HighlightWalk | null = null
/** Where the pointer stood last, and where it last stood on the shown hint's anchor. */
let lastAt: Point | null = null
let leftFrom: Point | null = null
/** Runs while the pointer is on its way to the shown hint: at its end, what it is on asks. */
let wayTimer: ReturnType<typeof setTimeout> | undefined
/** What scrolled and closed a hint the pointer raised, until its scroll ends. */
let scrolledBy: Node | null = null

const surfaceOf = (target: Element) => target.closest('[data-hint-surface]')
/** Whether `target` is on the shown hint's surface: one surface shows at a time. */
const onShownSurface = (target: EventTarget | null) =>
  shown.value !== null && target instanceof Element && surfaceOf(target) !== null
const warm = () => shown.value !== null || coolTimer !== undefined
/** The shown hint's surface holds itself up now (`HintKind.holds`). */
function held() {
  const now = shown.value
  return now !== null && kinds.get(now.kind)?.holds?.(now.anchor) === true
}

/** Whether the pointer stands within the shown hint, a surface it raised over its anchor. */
function coveredAt(event: PointerEvent) {
  const now = shown.value
  return (
    now?.by === 'pointer' && kinds.get(now.kind)?.covers?.(event.clientX, event.clientY) === true
  )
}

function stopRest() {
  clearTimeout(restTimer)
  restTimer = undefined
  pending = null
}

function stopGrace() {
  clearTimeout(graceTimer)
  graceTimer = undefined
}

function stopWay() {
  clearTimeout(wayTimer)
  wayTimer = undefined
}

/**
 * Whether the pointer at `at` is on its way from the shown hint's anchor to the hint, which it
 * raised and can enter: it left the anchor from `leftFrom`, and nothing took over since.
 */
function headingForHint(at: Point) {
  const now = shown.value
  if (now?.by !== 'pointer' || !leftFrom || hovered?.anchor !== now.anchor) return false
  const box = kinds.get(now.kind)?.reachable?.()
  return box !== null && box !== undefined && onWayTo(leftFrom, box, at)
}

/** The pointer goes on along the way: what it is on asks once it stands still there. */
function onWay() {
  stopWay()
  wayTimer = setTimeout(() => {
    wayTimer = undefined
    arrive(lastTarget)
  }, GRACE_MS)
}

/** The anchor `target` asks for, raised `by` focus or the pointer, which stands at `at`. */
function resolve(target: EventTarget | null, by: Raiser, at: Point | null = null): Asked | null {
  if (!(target instanceof Element)) return null
  for (const [kind, rules] of kinds) {
    const anchor = by === 'pointer' ? rules.pointedAnchor(target, at) : rules.focusedAnchor(target)
    if (anchor && reachedAt(rules.reaches, anchor, target, at)) return { kind, anchor }
  }
  return null
}

/**
 * Shows `asked`'s hint now, raised `by` the pointer or focus, if its kind lets it show; `rested`
 * says the pointer's rest brought it. One that does not show leaves the shown hint to its own
 * grace: the pointer moving from a cut name onto a whole one once kept the cut one's hint up for
 * as long as it rested there.
 */
function open(asked: Asked, by: Raiser, rested = false) {
  const rules = kinds.get(asked.kind)
  if (!rules || !asked.anchor.isConnected || underPopup(asked.anchor) || !rules.shows(asked.anchor))
    return
  stopRest()
  stopGrace()
  clearTimeout(coolTimer)
  coolTimer = undefined
  const now = shown.value
  if (now?.anchor === asked.anchor && now.kind === asked.kind && now.by === by) return
  shown.value = { ...asked, by, rested }
  leftFrom = by === 'pointer' ? lastAt : null
}

/** The anchor the pointer is on: the one it rests on, or the one under the hint laid over it. */
function underPointer(): Asked | null {
  return hovered ?? (covering && pointed.value ? resolve(pointed.value, 'pointer', lastAt) : null)
}

function close() {
  stopRest()
  stopGrace()
  stopWay()
  leftFrom = null
  if (!shown.value) return
  // Off a hint laid over its anchor the pointer is on what it covered, without moving: a scroll's
  // end asks for that again, and a press or Escape keeps it closed there.
  if (covering) hovered = underPointer()
  covering = false
  shown.value = null
  onSurface = false
  clearTimeout(coolTimer)
  coolTimer = setTimeout(() => {
    coolTimer = undefined
  }, WARM_MS)
}

/** The pointer left what held a hint it raised: the hint stays `GRACE_MS`, or while it is entered. */
function startGrace() {
  if (graceTimer !== undefined || shown.value?.by !== 'pointer') return
  graceTimer = setTimeout(() => {
    graceTimer = undefined
    const now = shown.value
    if (now?.by === 'pointer' && !onSurface && hovered?.anchor !== now.anchor && !held()) close()
  }, GRACE_MS)
}

/** The pointer is on `asked` from now on: it asks for its hint, at once while one is warm. */
function enter(asked: Asked) {
  // Passing another anchor must not replace a card whose text is selected.
  if (dismissed?.anchor === asked.anchor || scrolledBy || held()) return
  if (shown.value?.anchor === asked.anchor) {
    stopGrace()
    return
  }
  if (warm()) {
    open(asked, 'pointer')
    return
  }
  stopRest()
  pending = asked
  restTimer = setTimeout(() => {
    restTimer = undefined
    const waited = pending
    pending = null
    if (waited && hovered?.anchor === waited.anchor) open(waited, 'pointer', true)
  }, REST_MS)
}

function leave() {
  const left = hovered
  hovered = null
  if (!left) return
  if (dismissed?.anchor === left.anchor) dismissed = null
  if (pending?.anchor === left.anchor) stopRest()
  if (shown.value?.anchor === left.anchor) startGrace()
}

/** The pointer moved, or a scroll or a change of the page put another element under it. */
function point(event: PointerEvent) {
  if (event.pointerType === 'touch') return
  const target = event.target instanceof Element ? event.target : null
  const moved = event.type === 'pointermove'
  // Scrolling a focused row into view can put a different row under a stationary pointer.
  // Keep the keyboard's hint until the pointer really moves.
  if (shown.value?.by === 'focus' && lastAt?.x === event.clientX && lastAt.y === event.clientY)
    return
  pointed.value = target
  if (event.buttons !== 0) {
    drag()
    return
  }
  if (moved && (event.movementX || event.movementY)) {
    keyed = false
    if (scrolledBy) resume()
  }
  const at = { x: event.clientX, y: event.clientY }
  lastAt = at
  // A move within the element already heard changes nothing else, unless it crosses the edge of
  // a hint laid over that element or of what an anchor found from it reaches, or goes on along
  // the way to a hint; anchors are found on arrival.
  const over = coveredAt(event)
  const same = target === lastTarget && !crossesReach(target, at)
  if (moved && same && over === covering && wayTimer === undefined) {
    keepLeftFrom(at)
    return
  }
  lastTarget = target
  covering = over
  arrive(target, at)
  keepLeftFrom(at)
}

/** The pointer stands on the shown hint's anchor, not on its way off it: the way starts here. */
function keepLeftFrom(at: Point) {
  const now = shown.value
  if (wayTimer === undefined && now?.by === 'pointer' && hovered?.anchor === now.anchor)
    leftFrom = at
}

/** A button is down: the pointer is dragging, and shows no hint but one that holds itself up. */
function drag() {
  stopRest()
  if (shown.value?.by === 'pointer' && !held()) close()
}

/** Scrolling ended or the pointer moved again. Resume hints at the current anchor. */
function resume() {
  scrolledBy = null
  if (hovered?.anchor.isConnected) enter(hovered)
}

/**
 * The pointer is on `target` now: on the hint itself, on an anchor, or on neither; `at`, where it
 * moved to, unless it stood still there.
 */
function arrive(target: Element | null, at: Point | null = null) {
  if (target && (covering || surfaceOf(target))) {
    stopWay()
    leave()
    onSurface = true
    stopGrace()
    return
  }
  const offSurface = onSurface
  onSurface = false
  const asked = target ? resolve(target, 'pointer', at ?? lastAt) : null
  if (asked && asked.anchor === hovered?.anchor) {
    stopWay()
    askAgain(asked, target)
    return
  }
  // On its way from the anchor to the hint, the pointer passes over what lies between.
  if (at && !offSurface && headingForHint(at)) {
    onWay()
    return
  }
  stopWay()
  leave()
  // Off the hint and onto an anchor whose hint does not show, the hint goes after its grace as
  // it does off its own anchor: it stayed up for as long as the pointer rested there.
  if (offSurface) startGrace()
  if (!asked) {
    startGrace()
    return
  }
  hovered = asked
  enter(asked)
}

/** Another part of the area whose hint a press or Escape closed asks for it again. */
function askAgain(asked: Asked, part: Element | null) {
  if (dismissed?.anchor !== asked.anchor || part === dismissed.part) return
  if (!kinds.get(asked.kind)?.isArea(asked.anchor)) return
  dismissed = null
  enter(asked)
}

function pointerOut(event: PointerEvent) {
  if (event.pointerType === 'touch' || event.relatedTarget !== null) return
  // Out of the window: nothing on the page is under the pointer any more.
  clearPointer()
  startGrace()
}

function clearPointer() {
  pointed.value = null
  lastTarget = null
  onSurface = false
  covering = false
  stopWay()
  leave()
}

function press(event: PointerEvent) {
  keyed = false
  const now = shown.value
  if (now && kinds.get(now.kind)?.interactive && onShownSurface(event.target)) return
  const under = underPointer()
  if (under && event.target instanceof Element)
    dismissed = { anchor: under.anchor, part: event.target }
  stopRest()
  close()
}

function escape(event: KeyboardEvent) {
  if (event.key !== 'Escape' || event.isComposing || !shown.value) return
  event.preventDefault()
  event.stopImmediatePropagation()
  // The key goes no further, so the listener that hears every key never hears this one act.
  keyed = false
  const under = underPointer()
  if (under) dismissed = { anchor: under.anchor, part: pointed.value }
  close()
}

function focusIn(event: FocusEvent) {
  const target = event.target instanceof Element ? event.target : null
  focused.value = target
  walk?.follow(target)
  if (!keyed || !target) return
  // Focus a key moved is where the reader stands now, not where the pointer rests.
  clearPointer()
  showFocused(target)
}

/**
 * Focus a key brought to `target` shows its anchor's hint, if that is `only` where one is named;
 * on a highlighted row it names, only while a key's move put the highlight there and is the
 * reader's last act.
 */
function showFocused(target: Element, only?: HTMLElement) {
  if (onShownSurface(target) || !target.matches(':focus-visible')) return
  if (activeRowOf(target) && walk?.walked() !== true) return
  const asked = resolve(target, 'focus')
  if (asked && (only === undefined || asked.anchor === only)) open(asked, 'focus')
}

/**
 * The focused element names another row as highlighted, or none: the hint focus raised on the row
 * it named goes, and a key that moved the highlight shows the new row's.
 */
function highlightMoved() {
  const target = focused.value
  if (!target) return
  const now = shown.value
  if (now?.by === 'focus' && resolve(target, 'focus')?.anchor !== now.anchor) close()
  if (keyed) showFocused(target)
}

function focusOut(event: FocusEvent) {
  focused.value = null
  walk?.follow(null)
  const now = shown.value
  if (now?.by !== 'focus') return
  const keeps = (target: EventTarget | null) =>
    onShownSurface(target) || resolve(target, 'focus')?.anchor === now.anchor
  if (!keeps(event.target)) return
  // Focus moving among the parts of the anchor's area, or into its surface, keeps its hint; so
  // does focus leaving the surface for nothing, as it does from a control that is drawn again.
  const into = event.relatedTarget
  if (keeps(into) || (into === null && onShownSurface(event.target)) || held()) return
  close()
}

function scrolled(event: Event) {
  const scroller = event.target
  if (!(scroller instanceof Node)) return
  const now = shown.value
  if (now?.by === 'pointer' && scroller.contains(now.anchor)) {
    close()
    scrolledBy = scroller
  } else if (pending && scroller.contains(pending.anchor)) {
    stopRest()
    scrolledBy = scroller
  }
}

function scrollEnded(event: Event) {
  if (scrolledBy && event.target === scrolledBy) resume()
}

/** Closes whatever hint shows: another surface took the reader, or its anchor went. */
export const closeHint = close

/**
 * An anchor's box changed size, as a text does when the window or a panel narrows or widens it:
 * whether its hint may show is asked again, with no pointer moving. One that no longer shows
 * closes; under a resting pointer, one that shows now asks for its hint as on arrival, and under
 * focus a key brought it shows at once, as on focus, unless Escape or a press came since (`keyed`).
 */
export function hintAnchorResized(anchor: HTMLElement) {
  const now = shown.value
  if (now?.anchor === anchor) {
    if (!kinds.get(now.kind)?.shows(anchor)) close()
  } else if (hovered?.anchor === anchor && pending?.anchor !== anchor) enter(hovered)
  else if (keyed && focused.value) showFocused(focused.value, anchor)
}

/** An anchor left the page or stopped asking for a hint. */
export function hintAnchorGone(anchor: HTMLElement) {
  if (hovered?.anchor === anchor) hovered = null
  if (pending?.anchor === anchor) stopRest()
  if (dismissed?.anchor === anchor) dismissed = null
  if (shown.value?.anchor === anchor) close()
}

function listen(): () => void {
  const listening = new AbortController()
  const { signal } = listening
  const captured = { capture: true, signal }
  const quietly = { capture: true, passive: true, signal }
  document.addEventListener('pointerover', point, captured)
  document.addEventListener('pointermove', point, captured)
  document.addEventListener('pointerout', pointerOut, captured)
  document.addEventListener('pointerdown', press, captured)
  document.addEventListener(
    'keydown',
    (event: KeyboardEvent) => {
      keyed = !ACTING_KEYS.has(event.key)
    },
    captured,
  )
  walk = walkHighlight(signal, highlightMoved)
  // At the window, ahead of every listener on the page, so the key goes no further.
  window.addEventListener('keydown', escape, captured)
  document.addEventListener('focusin', focusIn, { signal })
  document.addEventListener('focusout', focusOut, { signal })
  document.addEventListener('scroll', scrolled, quietly)
  document.addEventListener('scrollend', scrollEnded, quietly)
  closeUnderPopups(shown, close, signal)
  return () => {
    listening.abort()
    walk = null
  }
}

function reset() {
  stopRest()
  stopGrace()
  lastAt = null
  leftFrom = null
  clearTimeout(coolTimer)
  coolTimer = undefined
  shown.value = null
  clearPointer()
  focused.value = null
  dismissed = null
  keyed = false
  scrolledBy = null
}

let hosts = 0
let stopListening: (() => void) | null = null

/**
 * Takes part in the manager for the life of the calling component, as the surface of `name`:
 * the first such surface starts the page's listeners, and the last to go stops them.
 */
export function useHintKind(name: string, rules: HintKind) {
  kinds.set(name, rules)
  hosts += 1
  if (hosts === 1) stopListening = listen()
  onScopeDispose(() => {
    kinds.delete(name)
    if (shown.value?.kind === name) close()
    hosts -= 1
    if (hosts > 0) return
    stopListening?.()
    stopListening = null
    reset()
  })
}
