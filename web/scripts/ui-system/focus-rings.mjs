/**
 * A focus ring is as wide as the one the keyboard's ring in `base.css` draws: `--size-focus-ring`,
 * which what a ring stands round keeps room for. Thirty rings wrote that width as `2px`, so the
 * token named a width they would not have followed.
 *
 * A focus ring is an outline a rule draws for a focus state: `:focus`, `:focus-visible` or
 * `:focus-within` in its selector or in one it is nested in, and not only inside `:not()`. Such an
 * outline may not write its width itself, in px, rem or a keyword, directly, in a fallback, or
 * through a custom property the same file sets to one. Any other outline keeps its own width: a
 * forced palette's 1px frame, a dashed drop target, a highlighted option's mark. No rule here
 * draws a focus ring for anything but a focus state; one that comes to is named beside them.
 *
 * How far the ring stands is held the same way (`outline-offset`): off its element by the scale's
 * spaces, or inside it by the ring's own width. A ring drawn inside by a written `-2px` left its
 * element's edge as soon as the token said another width, and what keeps room for the ring
 * (`--size-ring-room`) counted an air the ring did not follow.
 */
import { parse as parseCss } from 'postcss'
import selectorParser from 'postcss-selector-parser'

import { styleBlocks } from './sfc.mjs'

const FOCUS_STATES = new Set([':focus', ':focus-visible', ':focus-within'])

/** A width written out: a length in px or rem, or one of the keyword widths. */
const LITERAL_WIDTH =
  /(?<![\w.-])(?:(?:\d+\.?\d*|\.\d+)(?:px|rem)\b|(?:thin|medium|thick)(?![\w-]))/i

/** An offset written out, of either sign; a nought is no distance. */
const LITERAL_OFFSET = /(?<![\w.])-?(?!0(?:\.0+)?(?:px|rem))(?:\d+\.?\d*|\.\d+)(?:px|rem)\b/i

/** The custom properties a value reads, fallbacks included. */
const readProperties = (value) => [...value.matchAll(/var\(\s*(--[\w-]+)/g)].map(([, name]) => name)

function insideNot(node) {
  for (let current = node.parent; current; current = current.parent)
    if (current.type === 'pseudo' && current.value.toLowerCase() === ':not') return true
  return false
}

/** Whether a selector names a focus state other than as what an element is not. */
function namesFocus(selector) {
  let found = false
  try {
    selectorParser((root) => {
      root.walkPseudos((pseudo) => {
        if (FOCUS_STATES.has(pseudo.value.toLowerCase()) && !insideNot(pseudo)) found = true
      })
    }).processSync(selector)
  } catch {
    // A selector the parser cannot read is taken at its word: a focus state named anywhere.
    return /:focus(?:-visible|-within)?(?![\w-])/i.test(selector)
  }
  return found
}

/** Whether a declaration stands in a rule, or under one, that draws a focus state. */
function forFocus(declaration) {
  for (let rule = declaration.parent; rule; rule = rule.parent)
    if (rule.type === 'rule' && namesFocus(rule.selector)) return true
  return false
}

/**
 * The style blocks a file authors, each with the line its content starts on. A component's
 * blocks come from its SFC parse, so a `<style>` written inside its script is no block.
 */
function stylesOf(file, source) {
  return file.endsWith('.css')
    ? [{ css: source, line: 1 }]
    : styleBlocks(source).map(({ content, line }) => ({ css: content, line }))
}

export function scanFocusRings(sources) {
  const violations = []
  for (const { file, source } of sources) {
    if (!/\.(?:vue|css)$/.test(file)) continue
    const blocks = []
    for (const { css, line } of stylesOf(file, source)) {
      try {
        blocks.push({ tree: parseCss(css), line })
      } catch {
        // A block that is no stylesheet draws no ring, and the style linter refuses it.
      }
    }
    // A custom property any block of the file sets to a width counts in every block of it.
    const literal = new Set()
    for (const { tree } of blocks)
      tree.walkDecls(/^--/, (declaration) => {
        if (LITERAL_WIDTH.test(declaration.value)) literal.add(declaration.prop)
      })
    for (const { tree, line } of blocks)
      tree.walkDecls(/^outline(?:-width)?$/i, (declaration) => {
        if (!forFocus(declaration)) return
        const { value } = declaration
        if (LITERAL_WIDTH.test(value) || readProperties(value).some((name) => literal.has(name)))
          violations.push(
            `${file}:${line + declaration.source.start.line - 1}: writes the width of a focus ring itself; a focus ring's width is var(--size-focus-ring)`,
          )
      })
    for (const { tree, line } of blocks)
      tree.walkDecls(/^outline-offset$/i, (declaration) => {
        if (forFocus(declaration) && LITERAL_OFFSET.test(declaration.value))
          violations.push(
            `${file}:${line + declaration.source.start.line - 1}: writes how far a focus ring stands itself; it stands off by a space of the scale, or inside by var(--size-focus-ring)`,
          )
      })
  }
  return violations
}
