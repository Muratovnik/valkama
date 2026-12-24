/**
 * Focus a script places after a press of the pointer is not ringed unless it asks to be.
 *
 * The browser rings a scripted `focus()` from the last focus it made itself: a key's rings,
 * a pointer's does not. A press that never focuses on its own leaves that verdict where it
 * was, so a script's focus took whatever came before it, and here that was a ring on the
 * page's first press and after an earlier scripted focus. Reka's choice lists press that way:
 * the trigger prevents the press's own focus, then the list focuses an option under the
 * pointer and the choice hands focus back to the trigger, each by script, and each stood
 * ringed after a click.
 * Nothing in the library takes a ring's say, so the say is given where every such focus
 * passes: a `focus()` naming no `focusVisible` after a press, and before the next key,
 * names it false. After a key nothing changes. Where typing goes the browser's own verdict
 * stands (`takesTyping`): it shows focus there after a press too, since a writer must see
 * where the letters go, and a field a press took the reader to stood unframed until Enter.
 *
 * This is the one record of the last input, and `moveFocus` reads it too: a press of a mouse,
 * pen or finger (`pointerdown`, whatever its `pointerType`) or a key other than a bare modifier.
 * A pointer moving over the page is neither, so a write that ends after a round trip still
 * answers the input that started it. The inputs are counted as well, for `focusRight` to tell
 * whether one came after a given moment. The page's root carries the last one as
 * `data-last-input`, for a style that rings a row focus only names (`highlightedRow.css`).
 */
let lastInput: 'key' | 'pointer' | null = null
let inputs = 0

/** Whether a press of the pointer, and not a key, was the last input. */
export const pressedLast = (): boolean => lastInput === 'pointer'

/** How many presses and keys the page has had, as a mark to compare a later count with. */
export const inputCount = (): number => inputs

/**
 * The input types a reader types into, as the WICG `:focus-visible` polyfill lists them for
 * the browsers' own rule. A read-only field takes no letters, so a press leaves it quiet.
 */
const TYPED = new Set([
  'date',
  'datetime',
  'datetime-local',
  'email',
  'month',
  'number',
  'password',
  'search',
  'tel',
  'text',
  'time',
  'url',
  'week',
])

/** Whether typing goes into `node`, where the browser shows focus after a press as well. */
export function takesTyping(node: Element): boolean {
  if (node instanceof HTMLInputElement) return TYPED.has(node.type) && !node.readOnly
  if (node instanceof HTMLTextAreaElement) return !node.readOnly
  return node instanceof HTMLElement && node.isContentEditable
}

/** A key held for a press or another key is not a use of the keyboard on its own. */
const MODIFIERS = new Set(['Alt', 'AltGraph', 'CapsLock', 'Control', 'Meta', 'Shift'])

let listening = false

function record(input: 'key' | 'pointer') {
  lastInput = input
  inputs += 1
  document.documentElement.dataset.lastInput = input
}

/** Starts the record of the last input; once, however often it is asked. */
export function recordInput(): void {
  if (listening) return
  listening = true
  document.addEventListener('pointerdown', () => record('pointer'), { capture: true })
  document.addEventListener(
    'keydown',
    (event) => {
      if (!MODIFIERS.has(event.key)) record('key')
    },
    { capture: true },
  )
}

let installed = false

export function quietFocusAfterPress(): void {
  if (installed) return
  installed = true
  recordInput()
  for (const prototype of [HTMLElement.prototype, SVGElement.prototype]) {
    const focus = Object.getOwnPropertyDescriptor(prototype, 'focus')?.value as unknown
    if (typeof focus !== 'function') continue
    prototype.focus = function (this: HTMLElement | SVGElement, options?: FocusOptions) {
      const quiet = pressedLast() && options?.focusVisible === undefined && !takesTyping(this)
      Reflect.apply(focus, this, [quiet ? { ...options, focusVisible: false } : options])
    }
  }
}
