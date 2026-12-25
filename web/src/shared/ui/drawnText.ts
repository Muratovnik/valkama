/**
 * What an element draws a text as, so the whole words of it a cut shows (`WholeText`) are the
 * same drawing: its code a chip in code's type, its emphasis, its links, its breaks.
 *
 * Whatever draws a text in a markup of its own records, on the element whose content it draws,
 * the text that drawing stands for, as a hint of it gives that text: a title's runs stand for the
 * title as written, backticks and all (`textRuns.ts`); a rich text for its plain words
 * (`plainText`, `RichText`). The whole words over a cut element whose hint gives that text copy
 * the drawing rather than draw the text again. Drawn again from one renderer's model alone, a
 * preview drawn as rich text that starts with code read as plain words over it: no chip, and its
 * first letter 4px left of the cut one, the chip's inset.
 *
 * An element nothing recorded, or whose hint says other words than its drawing stands for, is
 * laid as its own text.
 */
import type { Directive } from 'vue'

/** The text each element's drawing stands for, read when a cut asks. */
const standing = new WeakMap<Element, () => string>()

/** Records that `host`'s content draws the text `text` gives, as a hint of it says it. */
export function drawsText(host: Element, text: () => string) {
  standing.set(host, text)
}

/**
 * The elements in `anchor`, itself first, whose drawings stand for `text`: the first that does
 * alone, or, for a line drawn in parts as a pair's name is (`PairName`), every one in order when
 * together they do. Null when none does.
 */
export function drawingsOf(anchor: Element, text: string): Element[] | null {
  const hosts = [anchor, ...anchor.querySelectorAll('*')].filter((each) => standing.has(each))
  const textOf = (host: Element) => standing.get(host)?.() ?? ''
  const one = hosts.find((host) => textOf(host) === text)
  if (one) return [one]
  return hosts.length && hosts.map((host) => textOf(host)).join('') === text ? hosts : null
}

/**
 * What draws a part of the page as its own: who it is (`id`), a place a key stops at, an address,
 * what it says to assistive technology and the hints it raises. A copy laid over the page keeps
 * none, so it repeats no id and holds nothing a key or a reader could reach.
 */
const OWN = /^(id|tabindex|href|role|aria-.*|data-tooltip.*|data-hint-.*)$/u

/** Each element in `root` without what makes it a part of the page in its own right (`OWN`). */
function quieted(root: Element) {
  for (const element of root.querySelectorAll('*'))
    for (const name of element.getAttributeNames())
      if (OWN.test(name)) element.removeAttribute(name)
}

/** A part that ends the line between two texts laid whole together, one under the other. */
export const LINE_END = '\n'

/**
 * Draws in `target` a copy of what `parts` draw, in order, in the type and look their own markup
 * gives it: a host's drawing copied, and words given as such laid as they are, as what a control
 * shows between several of its texts laid whole together (`WholeText`). A host that marks itself
 * as a title's runs (`data-text-runs`, `textRuns.ts`) passes the mark on, since the copy holds
 * those runs and plain words alone: what reads a title as written reads its code there between
 * backticks.
 */
export function copyDrawings(target: HTMLElement, parts: readonly (Element | string)[]) {
  target.replaceChildren(
    ...parts.flatMap<Node | string>((part) =>
      typeof part === 'string'
        ? [part === LINE_END ? document.createElement('br') : part]
        : [...part.childNodes].map((node) => node.cloneNode(true)),
    ),
  )
  quieted(target)
  for (const part of parts)
    if (typeof part !== 'string')
      for (const { name, value } of part.attributes)
        if (name === 'data-text-runs') target.setAttribute(name, value)
}

/** Records the text the element's content draws (`drawsText`), as its template binds it. */
export const vDrawsText: Directive<HTMLElement, () => string> = {
  beforeMount: (host, { value }) => drawsText(host, value),
  updated: (host, { value }) => drawsText(host, value),
}
