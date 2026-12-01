/**
 * Text that may also break after each `/`, which a browser does not offer on its own.
 *
 * A run of words joined by slashes, a path or `loading/empty/error/unavailable` in a
 * title, is one word to a browser. Wider than its line it either pushed past the edge
 * or, under `overflow-wrap: anywhere`, broke wherever the line ran out: «un» on one line
 * and «available» on the next. A word breaks inside now only when that one word is wider
 * than its line.
 *
 * Each piece that ends in a `/` is a span whose `::after` draws a zero-width space with
 * empty alternative text (`.slash-break` in `base.css`). The space is a place to break and
 * is not text: the text node, a selection's copy and the accessible name are the title as
 * written, character for character. A `<wbr>` was the place to break before, and Chromium
 * names an element with a space at each one («loading/ empty/ error»), so a screen reader
 * read a title that was never written; a zero-width space without the empty alternative is
 * read into the name as itself.
 *
 * A directive rather than a component: a title stands in every tile and every row of a
 * list, where a component instance each is a cost the board's budget refuses. The element
 * it sits on holds the text and nothing else.
 *
 * A text may break after other characters as well, given as the directive's argument
 * (`v-slash-breaks:[':/_']`) or to `slashPieces`: a tool's name as a client writes it,
 * `mcp:server/tool_name`, breaks after its `:` and each `_` too, since after its `/` it is
 * one run of words joined by `_`, wider than a narrow column. Without one, a text breaks
 * after each `/` alone.
 */
import type { Directive } from 'vue'

/** The class of a piece that may break after its `/` (`base.css`). */
export const SLASH_BREAK = 'slash-break'

/** The characters a text breaks after unless it is given others. */
const SLASH = '/'

/**
 * The text cut after each of the characters `after` names: every piece but the last ends in
 * one, and a text that ends in one is not cut after it.
 */
export function slashPieces(text: string, after = SLASH): string[] {
  const pieces: string[] = []
  let start = 0
  for (let at = 0; at < text.length - 1; at += 1)
    if (after.includes(text.charAt(at))) {
      pieces.push(text.slice(start, at + 1))
      start = at + 1
    }
  pieces.push(text.slice(start))
  return pieces
}

function piece(text: string) {
  const span = document.createElement('span')
  span.className = SLASH_BREAK
  span.textContent = text
  return span
}

/**
 * The text as the nodes the directive draws: a span for each piece that ends in one of the
 * characters `after` names.
 */
export function slashNodes(text: string, after = SLASH): (HTMLSpanElement | string)[] {
  const pieces = slashPieces(text, after)
  return pieces.map((part, index) => (index < pieces.length - 1 ? piece(part) : part))
}

/** The text and the characters each element was last drawn with. */
const drawn = new WeakMap<HTMLElement, { after: string; text: string }>()

function draw(element: HTMLElement, text: string, after = SLASH) {
  const last = drawn.get(element)
  if (last?.text === text && last.after === after) return
  drawn.set(element, { after, text })
  element.replaceChildren(...slashNodes(text, after))
}

export const vSlashBreaks: Directive<HTMLElement, string> = {
  beforeMount: (element, { value, arg }) => draw(element, value, arg),
  updated: (element, { value, arg }) => draw(element, value, arg),
}
