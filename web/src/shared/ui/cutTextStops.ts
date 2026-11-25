/**
 * A cut text that is no control, reached from the keyboard: the one rule for every such text.
 *
 * A text whose hint says its cut words whole (`v-tooltip.clipped`, or a detail with `words`) and
 * which is no control — nothing presses it, it holds no control and stands in none — is a stop of
 * the keyboard's walk while it is cut, so focus a key brings shows its whole words at once, as a
 * control's are shown (`hintManager.ts`); whole, it is none. Cut is what the hints already measure
 * (`textIsClipped`), read as the stop is settled. A name that is a control is reached as that
 * control, and one in a list, a tree or a table its keys walk as that row or cell: a stop of its
 * own there would break the one stop such a composite is.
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

import { textIsClipped, tooltipOf } from '@/shared/ui/tooltipAnchors.ts'

/** A `tabindex` the page's markup writes, not the one a stop has. */
const OWN_TABINDEX = '[tabindex]:not([data-tooltip-stop])'
/**
 * What a reader presses or works as one control: text in it or holding it is that control's. A tab
 * is a button, and a tree's rows are rows its keys move focus to, so neither needs a role here.
 */
const CONTROL = [
  'a[href]',
  'button',
  'input',
  'label',
  'select',
  'summary',
  'textarea',
  '[contenteditable]:not([contenteditable="false"])',
  ...[
    'button',
    'checkbox',
    'combobox',
    'grid',
    'gridcell',
    'link',
    'listbox',
    'menu',
    'menubar',
    'menuitem',
    'menuitemcheckbox',
    'menuitemradio',
    'option',
    'radio',
    'radiogroup',
    'row',
    'searchbox',
    'slider',
    'spinbutton',
    'switch',
    'textbox',
    'tree',
    'treeitem',
  ].map((role) => `[role="${role}"]`),
  // A row or a cell a table's keys move focus to, whatever role the table writes.
  ...['tr', 'td', 'th'].map((part) => `${part}${OWN_TABINDEX}`),
].join(', ')
/** What focus stands on by the page's own markup. */
const FOCUSABLE = `${CONTROL}, ${OWN_TABINDEX}`

/** The keyboard walks the page: from a Tab to the next press of the pointer. */
let walking = false

/** Whether the element's hint says its words whole while they are cut. */
function saysCutWords(element: HTMLElement) {
  const tooltip = tooltipOf(element)
  return tooltip !== undefined && (tooltip.clipped || tooltip.words !== '')
}

/**
 * Whether the element is a control, holds one, or stands in one or in what hides it: its words
 * are reached as that control's, or not at all, and never as a stop of their own.
 */
const isControlText = (element: HTMLElement) =>
  element.matches(FOCUSABLE) ||
  element.parentElement?.closest(`${CONTROL}, [aria-hidden="true"], [inert]`) != null ||
  element.querySelector(FOCUSABLE) !== null

/** A stop while the walk goes on, its words say themselves whole and are cut, and it is no control. */
function settleStop(element: HTMLElement) {
  const stop = element.dataset.tooltipStop !== undefined
  if (stop && element === document.activeElement) return
  const wanted =
    walking && saysCutWords(element) && !isControlText(element) && textIsClipped(element)
  if (wanted === stop) return
  if (wanted) {
    element.dataset.tooltipStop = ''
    element.tabIndex = 0
  } else unstop(element)
}

function unstop(element: HTMLElement) {
  delete element.dataset.tooltipStop
  element.removeAttribute('tabindex')
}

/** Every hinted element, and every stop, whose hint may have gone since it became one. */
function settleStops() {
  for (const element of document.querySelectorAll<HTMLElement>(
    '[data-tooltip], [data-tooltip-stop]',
  ))
    settleStop(element)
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
  if (target instanceof HTMLElement && target.dataset.tooltipStop !== undefined) settleStop(target)
}

/**
 * Settles the stops for the life of the calling component, the window's one hint host. A Tab is
 * heard as it goes down to the page, so what answers it there, as a drawer's ends sending focus
 * round, finds the stops settled.
 */
export function useCutTextStops() {
  const listening = new AbortController()
  const heard = { capture: true, signal: listening.signal }
  document.addEventListener('keydown', walked, heard)
  document.addEventListener('pointerdown', pressed, heard)
  document.addEventListener('focusout', left, heard)
  onScopeDispose(() => {
    listening.abort()
    walking = false
    settleStops()
  })
}
