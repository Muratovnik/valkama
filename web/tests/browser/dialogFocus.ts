/**
 * Where the keyboard's focus stands in a frame against what the window says over
 * its foot and against the body's own edges, by the rule in DESIGN.md («Dialogs and drawers»):
 * no control focused in the window's body stands under what the form says of a change or why a
 * save was refused, not even in part and not its focus ring (WCAG 2.4.11, Focus Not Obscured,
 * asks only that it not be hidden whole), and the body's top and lower edges cut off no side of
 * that ring. Read by the frame's hooks: its body `data-part="dialog-body"`, the box of those
 * words `data-part="said"`. In a drawer the strip `data-drawer-tabs` covers the upper
 * edge of `data-overlay-scroller` when reading the section below it.
 */
import type { Locator, Page } from '@playwright/test'

/** One stop of the walk: the focused control, and how far it and its ring are hidden. */
export interface FocusStop {
  /**
   * How far the control and its ring stand at or past the words' top: under the words over the
   * foot, or out of sight beyond them.
   */
  covered: number
  /** How far the body's top and lower edges cut the control and its ring off, together. */
  cut: number
  height: number
  name: string
  /** Where the ring's lower side stands, under the body's top edge. */
  ringBottom: number
  /** Where the words' top stands, under the body's top edge; `null` while nothing is said. */
  wordsTop: number | null
}

/**
 * The control focused in `node`'s body, measured; `null` when the focus is outside the body or
 * in the words. Run in the page, so it names nothing outside itself.
 */
function readStop(node: Element): FocusStop | null {
  const focused = document.activeElement
  const said = node.querySelector('[data-part="said"]')
  const body =
    node.querySelector('[data-part="dialog-body"]') ?? node.querySelector('[data-overlay-scroller]')
  if (!(focused instanceof HTMLElement) || !body?.contains(focused)) return null
  if (said?.contains(focused)) return null
  const box = focused.getBoundingClientRect()
  const style = getComputedStyle(focused)
  const ring =
    style.outlineStyle === 'none'
      ? 0
      : Number.parseFloat(style.outlineWidth) + Number.parseFloat(style.outlineOffset)
  const top = box.top - ring
  const bottom = box.bottom + ring
  const edge = body.getBoundingClientRect().top + body.clientTop
  const tabs = body.querySelector('[data-drawer-tabs]')
  const belowTabs =
    tabs &&
    !tabs.contains(focused) &&
    tabs.compareDocumentPosition(focused) & Node.DOCUMENT_POSITION_FOLLOWING
  const shownTop = belowTabs ? Math.max(edge, tabs.getBoundingClientRect().bottom) : edge
  const shownBottom = edge + body.clientHeight
  const words = said?.getBoundingClientRect()
  return {
    covered: words ? Math.max(0, bottom - Math.max(top, words.top)) : 0,
    cut: Math.max(0, shownTop - top) + Math.max(0, bottom - shownBottom),
    height: box.height,
    name: (focused.getAttribute('aria-label') ?? focused.textContent).trim().slice(0, 40),
    ringBottom: bottom - shownTop,
    wordsTop: words ? words.top - shownTop : null,
  }
}

/** The control focused in the frame's body as it stands now, or `null` outside the body. */
export const focusStop = (dialog: Locator) => dialog.evaluate(readStop)

/**
 * Presses Tab, or Shift+Tab with `back`, from `from` until focus has come into the dialog's body
 * and left it again, or `most` presses, and reads each control focused in the body.
 */
export async function walkFocus(
  page: Page,
  dialog: Locator,
  from: Locator,
  { back = false, most = 60 }: { back?: boolean; most?: number } = {},
): Promise<FocusStop[]> {
  await from.focus()
  const stops: FocusStop[] = []
  for (let press = 0; press < most; press++) {
    await page.keyboard.press(back ? 'Shift+Tab' : 'Tab')
    const stop = await focusStop(dialog)
    if (stop) stops.push(stop)
    else if (stops.length) break
  }
  return stops
}

/** Whether the dialog's body is longer than it shows, so the words over the foot cover some. */
export const bodyOverflows = (dialog: Locator) =>
  dialog.evaluate((node) => {
    const body = node.querySelector('[data-part="dialog-body"]')
    return Boolean(body && body.scrollHeight > body.clientHeight + 1)
  })

/** What the body shows of what it holds, top to lower edge, the words' top while they stand. */
export const shownRoom = (dialog: Locator) =>
  dialog.evaluate((node) => {
    const body = node.querySelector('[data-part="dialog-body"]')
    if (!body) return null
    const top = body.getBoundingClientRect().top + body.clientTop
    const words = node.querySelector('[data-part="said"]')?.getBoundingClientRect().top
    const edge = top + body.clientHeight
    return { top, lower: words === undefined ? edge : Math.min(edge, words) }
  })

/**
 * The line the caret is on in `field`, read off the field's own box and how far its text is
 * scrolled, for a caret at the start of its text or at its end: the first line stands under the
 * text's top padding, the last over its lower padding at the end of all it scrolls. `caret` is
 * where the caret is, which makes it that line.
 */
export const caretAtEdge = (field: Locator, edge: 'end' | 'start') =>
  field.evaluate((node, at) => {
    const area = node as HTMLTextAreaElement
    const style = getComputedStyle(area)
    const line = Number.parseFloat(style.lineHeight)
    const box = area.getBoundingClientRect()
    const start = at === 'start'
    // Where the text's own top stands, scrolled as it is.
    const text = box.top + area.clientTop - area.scrollTop
    const top = start
      ? text + Number.parseFloat(style.paddingTop)
      : text + area.scrollHeight - Number.parseFloat(style.paddingBottom) - line
    return {
      top,
      bottom: top + line,
      height: box.height,
      caret: area.selectionEnd === area.selectionStart ? area.selectionStart : -1,
      expected: start ? 0 : area.value.length,
    }
  }, edge)

/**
 * The first or the last line `field` shows, read off its own box: what stands for the caret's
 * line once the field's own scroll has taken that line out of its view.
 */
export const shownAtEdge = (field: Locator, edge: 'end' | 'start') =>
  field.evaluate((node, at) => {
    const area = node as HTMLTextAreaElement
    const line = Number.parseFloat(getComputedStyle(area).lineHeight)
    const box = area.getBoundingClientRect()
    const shown = box.top + area.clientTop
    const top = at === 'start' ? shown : shown + area.clientHeight - line
    return {
      top,
      bottom: top + line,
      height: box.height,
      caret: area.selectionEnd === area.selectionStart ? area.selectionStart : -1,
      expected: at === 'start' ? 0 : area.value.length,
    }
  }, edge)
