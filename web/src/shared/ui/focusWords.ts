/**
 * What focus shows of the hints of `v-tooltip` (`tooltipAnchors.ts`): the element whose hint focus
 * on an element asks for, and the cut texts it lays whole together. The hint manager asks it as
 * focus arrives or a key moves a highlight (`hintManager.ts`), and the surfaces draw the answer
 * (`TooltipHost`, `WholeText`). What a control is, and the row a field names as highlighted, are
 * `controlParts.ts`'s.
 *
 * Focus on a control also shows every detail and name it holds as its own, in reading order
 * (`focusDetailsOf`), by the owner's decision: under the line of its cut words where it cuts any,
 * which stays as it was, else alone.
 */
import { activeRowOf, CELL, CONTROL, PRESSED } from '@/shared/ui/controlParts.ts'
import { LINE_END } from '@/shared/ui/drawnText.ts'
import {
  saysCutWords,
  textIsClipped,
  tooltipAnchorOf,
  tooltipAreaOf,
  tooltipOf,
} from '@/shared/ui/tooltipAnchors.ts'

/**
 * The element whose hint focus on `target` shows: its own, its area's, or, for a control with no
 * hint of its own inside an element whose hint is its words whole (`clipped`), that element's,
 * since the control's words are a part of the words it cuts: a table's row name with an id after
 * it holds that hint on the line, and focus on the name's press showed nothing of what the
 * pointer saw there. A control inside an element with any other hint shows none of that hint: it
 * is not that element, and what the element's hint says is not its own.
 *
 * Failing those, a control shows the cut words it holds as its own (`ownWordsOf`), in it or in
 * what labels or describes it: the first, in reading order, that is cut now. Focus on a tree's row
 * stood on the row while the row's cut title lay in a cell inside it, and showed nothing, so a
 * keyboard reader who sees never read a long title there. Where it cuts several, that first one is
 * where they are laid whole together (`cutTogetherOf`). Where it cuts none, it shows the first
 * of its details (`focusDetailsOf`), which holds them all.
 *
 * Focus on an element that names a highlighted row (`aria-activedescendant`), as a search field
 * keeps focus over its list, stands on that row: it shows the row's own detail or name, as focus
 * on the row itself would, else the cut words the row holds as its own, and nothing of the
 * field's, so a row with neither whose words are whole shows none. The keys walked the task
 * finder's rows and the `@` list's with focus in the field, and a row's cut title showed nothing;
 * a Work filter's choice said what it lets through to the pointer alone.
 */
export function focusAnchorOf(target: EventTarget | null): HTMLElement | null {
  if (!(target instanceof Element)) return null
  const on = focusedOn(target)
  return 'anchor' in on
    ? on.anchor
    : (ownWordsOf(on.control).find((text) => textIsClipped(text)) ??
        detailsIn(on.control)[0] ??
        null)
}

/**
 * The details and names focus on `target` shows together, in reading order, and the control it
 * stands on: every hint that always shows (`speaksAlways`) that the control holds as its own, as
 * its cut words are held (`ownHintedOf`). Null where it holds none, and where focus stands on an
 * element whose hint it shows as such. Where the control cuts words of its own, they are shown
 * under the line of those words, which stays as it was (`WholeText`, or the first line of a
 * detail on cut words in `TooltipHost`); where it cuts none, alone. Before, focus showed none of
 * them: a side panel row's state was the pointer's alone.
 *
 * As with cut words, a row's cells are stops its keys reach, so a row shows only the details in
 * the cell of its first cut text, or, where it cuts none, of its first detail.
 */
export function focusDetailsOf(
  target: EventTarget | null,
): { control: Element; texts: HTMLElement[] } | null {
  if (!(target instanceof Element)) return null
  const on = focusedOn(target)
  if ('anchor' in on) return null
  const texts = detailsIn(on.control)
  return texts.length ? { control: on.control, texts } : null
}

/** The details a control holds as its own (`focusDetailsOf`). */
function detailsIn(control: Element): HTMLElement[] {
  const hinted = ownHintedOf(control)
  const lead =
    ownWordsOf(control).find((text) => textIsClipped(text)) ??
    hinted.find((text) => speaksAlways(text))
  if (!lead) return []
  const cell = cellIn(control, lead)
  return hinted.filter((text) => speaksAlways(text) && cellIn(control, text) === cell)
}

/** Whether the element's hint always shows: a detail or a name, not words said while cut. */
const speaksAlways = (text: Element) => tooltipOf(text)?.clipped === false

/** The cell of `control`'s row that holds `text`, or null where `control` is no row of cells. */
function cellIn(control: Element, text: Element) {
  const cell = text.closest(CELL)
  return cell && cell !== control && control.contains(cell) ? cell : null
}

/**
 * What focus on `target` stands on, for the hints: the element whose hint it shows as such — its
 * own, its area's, or the one whose cut words it is a part of — or the control whose own words it
 * shows: the row it names as highlighted, or itself.
 */
function focusedOn(target: Element): { anchor: HTMLElement } | { control: Element } {
  const row = activeRowOf(target)
  // A row's own detail or name shows always; its own cut words are among the words it holds.
  if (row) return tooltipOf(row)?.clipped === false ? { anchor: row } : { control: row }
  const anchor = tooltipAnchorOf(target)
  const speaks =
    anchor !== null &&
    (anchor === target ||
      tooltipAreaOf(target)?.contains(anchor) === true ||
      tooltipOf(anchor)?.kind === 'clipped')
  return speaks ? { anchor } : { control: target }
}

/**
 * The texts focus on `target` lays whole as one line, in reading order, where the control it
 * stands on cuts more than one of its own (`ownWordsOf`): every one of them from the first it cuts
 * to the last, a whole one between them too, so they read on as the control shows them; none where
 * it cuts one or none, whose words `focusAnchorOf` names alone. One surface shows at a time, and
 * the first cut one was all a keyboard reader read: a side panel's link that cut its goal kept its
 * cut title from the keys. They are laid from the first one's place, as its whole words are, and
 * read on from there (`WholeText`); the pointer still lays each one over itself.
 *
 * A row's cells are stops its keys reach, each laying its own words, so a row lays together only
 * the texts in the cell of its first cut one: a goal's row laid its title, its state and its
 * holder across the columns, though → reached the holder's cell and laid it there.
 */
export function cutTogetherOf(target: EventTarget | null): HTMLElement[] {
  if (!(target instanceof Element)) return []
  const on = focusedOn(target)
  if ('anchor' in on) return []
  const { control } = on
  const own = ownWordsOf(control)
  const lead = own.find((text) => textIsClipped(text))
  const texts = lead ? own.filter((text) => cellIn(control, text) === cellIn(control, lead)) : []
  const cut = texts.map((text) => textIsClipped(text))
  const [first, last] = [cut.indexOf(true), cut.lastIndexOf(true)]
  return first >= 0 && last > first ? texts.slice(first, last + 1) : []
}

/** The words a text's hint says whole: its own words where it adds a detail, else its text. */
export function wordsOf(text: Element): string {
  const tooltip = tooltipOf(text)
  return tooltip ? tooltip.words || tooltip.text : ''
}

/**
 * The texts a control holds as its own whose hint says their words whole (`saysCutWords`), in
 * reading order, cut or not (`ownHintedOf`). A text inside another of them is said by that one,
 * and is not one again.
 */
function ownWordsOf(control: Element): HTMLElement[] {
  const texts = ownHintedOf(control).filter((text) => saysCutWords(text))
  return texts.filter((text, at) => !texts.slice(0, at).some((outer) => outer.contains(text)))
}

/**
 * The hinted elements a control holds as its own, in reading order: those in its own words'
 * places (`wordPlacesOf`). A text in another control inside such a place is that control's, but a
 * row's cells are the row's: a tree row's cut holder is shown by focus on the holder's cell, which
 * the row's keys reach, while focus on the row shows its cut title. Words inside a text that says
 * cut words are said by that text and are not one again; a detail or a name there still is.
 */
function ownHintedOf(control: Element): HTMLElement[] {
  const texts = new Set<HTMLElement>()
  for (const place of wordPlacesOf(control))
    for (const text of hintedIn(place)) if (ownedBy(text, place)) texts.add(text)
  // The page's hinted elements stand in reading order; one or none needs no order.
  const ordered =
    texts.size > 1
      ? [...document.querySelectorAll<HTMLElement>('[data-tooltip]')].filter((text) =>
          texts.has(text),
        )
      : [...texts]
  return ordered.filter(
    (text, at) =>
      speaksAlways(text) ||
      !ordered.slice(0, at).some((outer) => saysCutWords(outer) && outer.contains(text)),
  )
}

/**
 * What the page shows between two texts laid whole together (`cutTogetherOf`), as it stands
 * there: the words and marks between them in the control or label that holds both, as a side
 * panel's link has «›» between its goal and its title, spaced as words are; where nothing stands
 * between them, or where no one control or label holds both, a line's end (`LINE_END`) if the
 * second stands under the first, else a space. Joined by a space, a question's title and the
 * excerpt under it read as one sentence. Text hidden from sight, or kept for a reader alone, is
 * none of it.
 */
export function shownBetween(before: Element, after: Element): string {
  const nothing = standsUnder(after, before) ? LINE_END : ' '
  const range = document.createRange()
  range.setStartAfter(before)
  range.setEndBefore(after)
  const box = range.commonAncestorContainer
  const place = box instanceof Element ? box.closest(`${PRESSED}, label`) : null
  if (range.collapsed || !place) return nothing
  const walker = document.createTreeWalker(place, NodeFilter.SHOW_TEXT)
  const said: string[] = []
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const inked = node.parentElement
    const words = node.textContent?.trim() ?? ''
    if (!words || !inked || !range.intersectsNode(node)) continue
    if (
      inked.closest('.visually-hidden') ||
      inked.checkVisibility?.({ visibilityProperty: true }) === false
    )
      continue
    said.push(words)
  }
  return said.length ? ` ${said.join(' ')} ` : nothing
}

function standsUnder(text: Element, over: Element) {
  const [lower, upper] = [text.getBoundingClientRect(), over.getBoundingClientRect()]
  return upper.height > 0 && lower.top >= upper.bottom - 1
}

/**
 * Where a control's own words stand: in it, where it is pressed or chosen as one (`PRESSED`), and,
 * for every control, in what labels or describes it — a `<label>` around it or for it, and what its
 * `aria-labelledby` and `aria-describedby` name — the words a reader hears of it. A field's own
 * text is what is typed in it, and a composite's or a landing's are its items': neither is pressed
 * as one, and a landing is no control, so its title is no word of its own. Focus on a question's
 * radio stood on the radio while its option's cut excerpt lay in the `<label>` around it, and on a
 * space's radio while its project's cut folder lay beside it, and showed nothing.
 */
function wordPlacesOf(control: Element): Element[] {
  const places = control.matches(PRESSED) ? [control] : []
  if (!control.matches(CONTROL) || control instanceof HTMLLabelElement) return places
  const labels =
    'labels' in control ? (control.labels as NodeListOf<HTMLLabelElement> | null) : null
  const named = ['aria-labelledby', 'aria-describedby']
    .flatMap((attribute) => (control.getAttribute(attribute) ?? '').split(/\s+/))
    .filter(Boolean)
    .map((id) => document.querySelector(`#${CSS.escape(id)}`))
    .filter((place) => place !== null)
  return [...places, ...(labels ?? []), ...named]
}

/** The hinted elements a place holds, itself among them. */
const hintedIn = (place: Element) => [
  ...(place.matches('[data-tooltip]') ? [place as HTMLElement] : []),
  ...place.querySelectorAll<HTMLElement>('[data-tooltip]'),
]

/** Whether no control inside `place` holds `text`, but for a cell of the row it is. */
function ownedBy(text: Element, place: Element) {
  for (
    let holder = text.closest(CONTROL);
    holder && holder !== place && place.contains(holder);
    holder = holder.parentElement?.closest(CONTROL) ?? null
  )
    if (!holder.matches(CELL)) return false
  return true
}
