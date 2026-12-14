/** Layout checks for text clipped by the browser. */
import type { Box } from '@/shared/ui/hintPlacement.ts'

/** Overflow under which a box shows less than it holds. `visible` lets it run on. */
const CUTS = new Set(['hidden', 'clip', 'auto', 'scroll'])
/** How many elements inside a hint's element are looked at: a hint sits on a control. */
const LOOK_AT = 40
/** Half the unit the browser lays a line out in, 1/64px: less than any line past its box. */
const ACROSS_NOISE = 1 / 128

/** The text a box shows or cuts, less the shared copy kept for assistive technology. */
function shownText(box: HTMLElement, limit = LOOK_AT): Text[] {
  const walker = document.createTreeWalker(box, NodeFilter.SHOW_TEXT)
  const found: Text[] = []
  for (let node = walker.nextNode(); node && found.length < limit; node = walker.nextNode()) {
    const hidden = node.parentElement?.closest('.visually-hidden')
    if (node.textContent?.trim() && !(hidden && box.contains(hidden))) found.push(node as Text)
  }
  return found
}

/**
 * Where to stop when only part of a head can scroll away. Keep a cut line, or a
 * reading and its label, together. A line can run past a trimmed layout box, so
 * measure the text too. Going up the head once also catches neighbouring cells
 * whose taller letters cross the new edge.
 */
export function wholeLineOffset(head: HTMLElement, end: number) {
  const top = head.getBoundingClientRect().top
  const range = document.createRange()
  const boxes = shownText(head, Infinity).flatMap((node) => {
    range.selectNodeContents(node)
    return [...range.getClientRects()]
  })
  for (const cell of head.querySelectorAll('.metric-group > .metric')) {
    boxes.push(cell.getBoundingClientRect())
  }
  let edge = end
  for (const box of boxes.sort((a, b) => b.top - a.top)) {
    if (box.width && box.top < top + edge && box.bottom > top + edge) {
      edge = Math.floor(box.top - top)
    }
  }
  return Math.max(0, edge)
}

/**
 * Whether at least half of a letter, across and down, is on screen: not cut away by a box between
 * it and `element` that shows less than it holds, nor hidden. A label kept for a reader alone is
 * laid out in a box a pixel wide that shows a pixel of its first letter; a word folded onto a
 * line its mark cuts is laid out under it and shows none.
 */
function inSight(letter: DOMRect, inked: Element, element: HTMLElement): boolean {
  if (getComputedStyle(inked).visibility !== 'visible') return false
  let [left, top, right, bottom] = [letter.left, letter.top, letter.right, letter.bottom]
  for (let box: Element | null = inked; box; box = box === element ? null : box.parentElement) {
    const style = getComputedStyle(box)
    const clips = style.clipPath !== 'none'
    if (!clips && !CUTS.has(style.overflowX) && !CUTS.has(style.overflowY)) continue
    const edges = box.getBoundingClientRect()
    if (clips || CUTS.has(style.overflowX)) {
      left = Math.max(left, edges.left + (Number.parseFloat(style.borderLeftWidth) || 0))
      right = Math.min(right, edges.right - (Number.parseFloat(style.borderRightWidth) || 0))
    }
    if (clips || CUTS.has(style.overflowY)) {
      top = Math.max(top, edges.top + (Number.parseFloat(style.borderTopWidth) || 0))
      bottom = Math.min(bottom, edges.bottom - (Number.parseFloat(style.borderBottomWidth) || 0))
    }
  }
  return right - left >= letter.width / 2 && bottom - top >= letter.height / 2
}

/**
 * The first letter of the words the element shows, where it stands, and the element whose type
 * draws it: where the whole of a cut text starts (`WholeText`). Null for an element none of whose
 * words is on screen (`inSight`). Text hidden from assistive technology inside it is a glyph or a
 * shortened form, as a «+» before a label or a shortcut after it, never the words the hint makes
 * whole: laid from the «+» of a hidden «New work», the words stood over the sign.
 */
export function firstLetterOf(element: HTMLElement): { box: DOMRect; inked: Element } | null {
  const range = document.createRange()
  for (const node of shownText(element)) {
    const at = node.data.search(/\S/u)
    const inked = node.parentElement
    if (!inked || at < 0) continue
    const glyph = inked.closest('[aria-hidden="true"]')
    if (glyph && glyph !== element && element.contains(glyph)) continue
    range.setStart(node, at)
    range.setEnd(node, at + 1)
    const box = range.getBoundingClientRect()
    // A text laid out nowhere, as one a closed part holds, is not where the words start. Words
    // laid out and out of sight are where they start, hidden: a count after them is not.
    if (box.width > 0 && box.height > 0) return inSight(box, inked, element) ? { box, inked } : null
  }
  return null
}

/**
 * Whether a box that holds more than it shows hides text by it, `across` or down: a line of
 * its text laid out past the edge it cuts at, its padding box. What it holds past that edge
 * may be no text at all — a press's hit area standing past its words, as `.chart-press` has
 * one 12px to each side and 8px over and under — and that is nothing the hint has to say.
 * Counted, it showed the hint of a table's name that stood whole. The letters of a line stand
 * a little past a box no taller than its leading, so down only a line a quarter past counts.
 * Across, the browser lays a line out in steps of 1/64px and ends one that stands past its box
 * by any of them in an ellipsis, so only less than one of them, a measure's noise, is forgiven
 * (`ACROSS_NOISE`): forgiven half a pixel, a name of the value panel laid out 0.5px past its box
 * showed «…» and no hint.
 */
function hidesText(box: HTMLElement, across: boolean): boolean {
  const style = getComputedStyle(box)
  const edges = box.getBoundingClientRect()
  const inset = (side: 'Left' | 'Right' | 'Top' | 'Bottom') =>
    Number.parseFloat(style[`border${side}Width`]) || 0
  const [start, end] = across
    ? [edges.left + inset('Left'), edges.right - inset('Right')]
    : [edges.top + inset('Top'), edges.bottom - inset('Bottom')]
  const range = document.createRange()
  return shownText(box).some((node) => {
    range.selectNodeContents(node)
    return [...range.getClientRects()].some((line) => {
      const [from, to, size] = across
        ? [line.left, line.right, line.width]
        : [line.top, line.bottom, line.height]
      const slack = across ? ACROSS_NOISE : Math.max(1, size / 4)
      return size > 0 && (to > end + slack || from < start - slack)
    })
  })
}

/**
 * Whether the element or something in it shows less text than it holds, across or down.
 * Read at the moment the hint would show, so it answers for the width the box has then.
 * A box counts while it cuts what it holds and what it hides is text (`hidesText`).
 *
 * The shared copy for assistive technology (`.visually-hidden`) is never shown, so it is
 * never cut: counted, it held up the hint of every element that keeps one, as a mark whose
 * short words stand on screen keeps its whole words. A label a narrow place hides for want
 * of room is hidden by a rule of its own, and counts: its hint names the element (`namesHidden`).
 */
export function textIsClipped(element: HTMLElement): boolean {
  return boxesOf(element).some((box) => {
    const cut = cutOf(box)
    return cut.across || cut.down
  })
}

/** The element and what it holds, as far as a hint looks. */
const boxesOf = (element: HTMLElement) => [
  element,
  ...[...element.querySelectorAll<HTMLElement>('*')].slice(0, LOOK_AT),
]

/** Whether `box` hides text it holds across or down (`textIsClipped`). */
function cutOf(box: HTMLElement): { across: boolean; down: boolean } {
  if (!box.textContent?.trim() || box.classList.contains('visually-hidden'))
    return { across: false, down: false }
  const style = getComputedStyle(box)
  return {
    // The box's whole pixel widths can agree while the browser cuts a fraction of a pixel.
    across: CUTS.has(style.overflowX) && hidesText(box, true),
    down:
      CUTS.has(style.overflowY) && box.scrollHeight > box.clientHeight + 1 && hidesText(box, false),
  }
}

/**
 * The box the lines of a text cut down show in, as a clamp of two lines shows two with an
 * ellipsis ending the second, in the window's coordinates: the content box of each box that cuts
 * the element's text down, together. Null where its text is cut across alone, on its one line.
 * The whole words laid over it cover all of it: laid from the first letter on one line, they
 * left the clamp's second line and its ellipsis showing under them, and the text read twice.
 */
export function cutLinesOf(element: HTMLElement): Box | null {
  let lines: Box | null = null
  for (const box of boxesOf(element)) {
    if (!cutOf(box).down) continue
    const style = getComputedStyle(box)
    const edges = box.getBoundingClientRect()
    // Drawn larger or smaller than its type, as on a zoomed canvas, its insets are too.
    const scale = box.offsetHeight > 0 ? edges.height / box.offsetHeight : 1
    const inset = (side: 'Left' | 'Right' | 'Top' | 'Bottom') =>
      ((Number.parseFloat(style[`border${side}Width`]) || 0) +
        (Number.parseFloat(style[`padding${side}`]) || 0)) *
      scale
    const content = {
      left: edges.left + inset('Left'),
      right: edges.right - inset('Right'),
      top: edges.top + inset('Top'),
      bottom: edges.bottom - inset('Bottom'),
    }
    lines = lines
      ? {
          left: Math.min(lines.left, content.left),
          right: Math.max(lines.right, content.right),
          top: Math.min(lines.top, content.top),
          bottom: Math.max(lines.bottom, content.bottom),
        }
      : content
  }
  return lines
}
