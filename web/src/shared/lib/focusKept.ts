/**
 * Keeps the keyboard's place when what held the focus goes.
 *
 * A view that puts other content in the place of what it showed — Retry giving way to what was
 * read, a row leaving its list, a way out going with the thing it led out of — takes the focused
 * control with it, and the browser then leaves focus on the page itself: the keys a view answers
 * were heard by nobody, and a screen reader stood nowhere. This is one rule for the whole page,
 * so a view needs one of its own only where it knows a better place:
 *
 * - What held focus and left the page, or is shown no more, hands it to the nearest part still on
 *   screen around the place it stood: its row, its section, its panel. A part whose own heading is
 *   in sight gives it to the heading, which says what the part is. With nothing left around it,
 *   `root` says which view is on show.
 * - What was disabled under focus and is enabled again takes it back.
 *
 * It acts two frames after the change, so a view's own landing and a menu's return go first, and
 * a place it gives is provisional (`standIn`): a landing that comes later, after a round trip,
 * still finds focus on nothing. It scrolls nothing, since the reader asked to go nowhere. A press
 * on empty ground sends focus to the page while the control it left still stands, and that is
 * left alone.
 */
import { focusOnNothing, giveBack, standIn } from '@/shared/lib/focusRight.ts'

/** The parts of a page a reader knows as places, and whatever takes focus already. */
const PLACE = [
  'section, article, aside, form, nav, main, dialog, li, tr, [tabindex]',
  '[role="region"], [role="group"], [role="dialog"], [role="tabpanel"], [role="listitem"]',
].join(', ')
const HEADING = 'h1, h2, h3, h4, h5, h6, [role="heading"]'

const usable = (node: Element) =>
  node.isConnected && node.checkVisibility({ visibilityProperty: true }) && !node.closest('[inert]')

/** Whether `heading` is seen where it stands: a name kept for a screen reader has no box. */
function inSight(heading: Element) {
  const { bottom, left, right, top, width } = heading.getBoundingClientRect()
  if (width <= 1) return false
  const hit = document.elementFromPoint((left + right) / 2, (top + bottom) / 2)
  return heading.contains(hit)
}

/** The heading that names `place`: its own, not that of a part inside it. */
const nameOf = (place: Element) =>
  [...place.querySelectorAll<HTMLElement>(HEADING)].find(
    (heading) => heading.parentElement?.closest(PLACE) === place && usable(heading),
  )

/** The places around `node`, the nearest first. */
function placesAround(node: Element) {
  const places: HTMLElement[] = []
  let place = node.parentElement?.closest<HTMLElement>(PLACE)
  while (place) {
    places.push(place)
    place = place.parentElement?.closest<HTMLElement>(PLACE)
  }
  return places
}

/** Starts the rule for this page; `root` is the view on show, for focus that left nothing near. */
export function keepFocus(root: () => HTMLElement | null | undefined): void {
  let held: HTMLElement | SVGElement | null = null
  /** Read as focus comes to `held`: once it has gone, nothing says where it stood. */
  let around: HTMLElement[] = []
  /** `held` was disabled under focus, so it is owed the focus once it is enabled. */
  let owed = false
  let settling = false

  function land() {
    const place = around.find((node) => usable(node)) ?? root()
    if (!place) return
    const heading = nameOf(place)
    standIn(heading && inSight(heading) ? heading : place)
  }

  function settle() {
    settling = false
    if (!held || document.activeElement === held || !focusOnNothing()) return
    if (!usable(held)) land()
    else if (!held.matches(':disabled')) {
      const control = held
      held = null
      if (owed) giveBack(control)
    }
  }

  function changed() {
    if (!held) return
    if (held.matches(':disabled')) owed = true
    if (settling || (held.isConnected && document.activeElement === held)) return
    settling = true
    requestAnimationFrame(() => requestAnimationFrame(settle))
  }

  document.addEventListener(
    'focusin',
    ({ target }) => {
      if (!(target instanceof HTMLElement || target instanceof SVGElement)) return
      held = target
      around = placesAround(target)
      owed = false
    },
    { capture: true },
  )
  document.addEventListener('focusout', changed, { capture: true })
  new MutationObserver(changed).observe(document.body, {
    attributeFilter: ['disabled'],
    childList: true,
    subtree: true,
  })
}
