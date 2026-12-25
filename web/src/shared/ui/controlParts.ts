/**
 * What a reader presses, chooses or works as one control, as the hints read it: words that stand
 * in a control, or in what labels or describes one, are that control's. Focus on a control shows
 * the cut words it holds as its own (`focusAnchorOf`), and a cut text in none is a stop of its own
 * (`cutTextStops.ts`).
 */

const roles = (...names: string[]) => names.map((name) => `[role="${name}"]`)

/** A `tabindex` the page's markup writes, not the one a cut text's stop has (`cutTextStops.ts`). */
const OWN_TABINDEX = '[tabindex]:not([data-tooltip-stop])'

/**
 * What is pressed or chosen as one, the words in it its own. A tab is a button, and a tree's rows
 * are rows its keys move focus to, so neither needs a role here.
 */
export const PRESSED = [
  'a[href]',
  'button',
  'summary',
  ...roles(
    'button',
    'checkbox',
    'combobox',
    'gridcell',
    'link',
    'menuitem',
    'menuitemcheckbox',
    'menuitemradio',
    'option',
    'radio',
    'row',
    'switch',
    'treeitem',
  ),
  // A row or a cell a table's keys move focus to, whatever role the table writes.
  ...['tr', 'td', 'th'].map((part) => `${part}${OWN_TABINDEX}`),
].join(', ')

/**
 * Every control: what is pressed as one, a field whose words are what is typed in it, and a
 * composite its keys walk, whose words are its items'.
 */
export const CONTROL = [
  PRESSED,
  'input',
  'label',
  'select',
  'textarea',
  '[contenteditable]:not([contenteditable="false"])',
  ...roles(
    'grid',
    'listbox',
    'menu',
    'menubar',
    'radiogroup',
    'searchbox',
    'slider',
    'spinbutton',
    'textbox',
    'tree',
  ),
].join(', ')

const TYPED = [
  'textarea',
  // The kinds of input that take no letters: a tick, a colour, a press.
  `input${['button', 'checkbox', 'color', 'file', 'radio', 'range', 'reset', 'submit']
    .map((kind) => `:not([type="${kind}"])`)
    .join('')}`,
  '[contenteditable]:not([contenteditable="false"])',
  ...roles('textbox'),
].join(', ')

/** Whether what a key went to is typed in, so that Ctrl+Z there takes back its own letters. */
export const typesText = (target: EventTarget | null) =>
  target instanceof Element && target.closest(TYPED) !== null

/** What focus stands on by the page's own markup. */
export const FOCUSABLE = `${CONTROL}, ${OWN_TABINDEX}`

/** A row's part: what a row's cells say is the row's. */
export const CELL = 'td, th, [role="gridcell"]'

/**
 * The row an element names as the one its keys highlight (`aria-activedescendant`), as a search
 * field keeping focus over its list does, or null: for the hints, focus on the element stands on
 * that row.
 */
export function activeRowOf(element: Element): HTMLElement | null {
  const id = element.getAttribute('aria-activedescendant')
  const row = id ? element.ownerDocument.querySelector(`#${CSS.escape(id)}`) : null
  return row instanceof HTMLElement ? row : null
}
