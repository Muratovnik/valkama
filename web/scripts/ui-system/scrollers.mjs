/**
 * A scroller holds what is placed inside it: a rule that gives an element a scroll of its own
 * also makes it the containing block of its absolutely placed content.
 *
 * Without that, a label only a screen reader hears (`.visually-hidden`), standing far down a long
 * pane, is placed against whatever holds the pane. It does not scroll with its neighbours, it
 * stretches that outer box to the pane's whole content, and the page grows a second scroll bar
 * beside the pane's own. The drawer had it first, the questions page after it.
 *
 * The rule itself, or another rule of the same file for the same element, sets `position` to
 * anything but `static`, or a `contain` that places its content (`layout`, `paint`, `content`,
 * `strict`). `container-type` does not do it: a query container no longer contains layout.
 */
import { rulesOf, stylesOf } from './css-rules.mjs'

const SCROLLS = /(?:^|\s)overflow(?:-(?:x|y|block|inline))?: [^;]*\b(?:auto|scroll)\b/
const HOLDS =
  /(?:^|\s)(?:position: (?:relative|absolute|fixed|sticky)|contain: [^;]*\b(?:layout|paint|content|strict)\b)/

/** The element a rule styles: its innermost selector, without the at-rules around it. */
const elementOf = (chain) => chain.filter((name) => !name.startsWith('@')).join(' ')

export function scanScrollers(sources) {
  const violations = []
  for (const { file, source } of sources) {
    const rules = [...rulesOf(stylesOf(file, source))].map(({ chain, own }) => ({
      element: elementOf(chain),
      own,
    }))
    const holding = new Set(
      rules.filter(({ own }) => HOLDS.test(own)).map(({ element }) => element),
    )
    for (const { element, own } of rules)
      if (SCROLLS.test(own) && !holding.has(element))
        violations.push(
          `${file}: ${element} scrolls and holds nothing placed inside it; give it position: relative`,
        )
  }
  return violations
}
