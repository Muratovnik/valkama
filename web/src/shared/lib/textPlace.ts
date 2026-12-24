/**
 * The address of a passage somebody selected, and the passage found again by it.
 *
 * The address is written into the text that refers to the passage, so nothing is stored apart
 * from that text: `docs/plan.md#kb:a7f3:~:text=…` for a document and
 * `/open/MAIN-12#comment-34:~:text=…` for what is written on a work item. After `:~:text=` stands
 * the text directive of URL text fragments (WICG), `[prefix-,]start[,end][,-suffix]`: the words
 * themselves and a few before and after them, so the passage is found by what it says and not by
 * where it stood.
 *
 * Words are compared without their spaces, because a line end, a table cell and the gap between
 * two paragraphs are drawn differently and written the same.
 */

/** Where a place in an address starts, after the anchor it stands under. */
const PLACE = ':~:text='

/** A passage as its own words name it. `end` is set where the passage is too long to write whole. */
export interface TextPlace {
  end: string
  prefix: string
  start: string
  suffix: string
}

/** The passage stands as it was; it was edited between the same neighbours; or it is not here. */
export type FoundPlace =
  { range: Range; status: 'changed' | 'found' } | { range: null; status: 'missing' }

/** A passage longer than this is written by its two ends. */
const WHOLE = 160
const EDGE = 60
const CONTEXT = 16
/** An edited passage is looked for no further than this between its neighbours. */
const MAX_CHANGED = 2000

/** What Markdown, a link's address or the directive itself would read as its own. */
const RESERVED = /[\s\\%,&()<>-]/gu
/** The signs given, each as the bytes a link's address writes it in. */
export const percentEncoded = (signs: string) =>
  [...new TextEncoder().encode(signs)]
    .map((byte) => `%${byte.toString(16).toUpperCase().padStart(2, '0')}`)
    .join('')
const encoded = (text: string) => text.replaceAll(RESERVED, (sign) => percentEncoded(sign))

function decoded(text: string): string {
  try {
    return decodeURIComponent(text)
  } catch {
    return text
  }
}

const bare = (text: string) => text.replaceAll(/\s+/gu, '')

/** The address's tail for a place, to stand after its anchor's `#…`. */
export function writePlace({ end, prefix, start, suffix }: TextPlace): string {
  const parts = [
    ...(prefix ? [`${encoded(prefix)}-`] : []),
    encoded(start),
    ...(end ? [encoded(end)] : []),
    ...(suffix ? [`-${encoded(suffix)}`] : []),
  ]
  return PLACE + parts.join(',')
}

/** An address's suffix taken apart: the anchor or line, and the passage under it, if one is named. */
export function splitPlace(suffix: string): { anchor: string; place: TextPlace | null } {
  const at = suffix.indexOf(PLACE)
  if (at === -1) return { anchor: suffix, place: null }
  const written = suffix.slice(0, at)
  const anchor = written === '#' ? '' : written
  const parts = suffix.slice(at + PLACE.length).split(',')
  const prefix = parts.length > 1 && parts[0].endsWith('-') ? (parts.shift() ?? '') : ''
  const after = parts.length > 1 && parts.at(-1)?.startsWith('-') ? (parts.pop() ?? '') : ''
  const [start = '', end = ''] = parts
  if (!bare(decoded(start))) return { anchor, place: null }
  return {
    anchor,
    place: {
      prefix: decoded(prefix.slice(0, -1)),
      start: decoded(start),
      end: decoded(end),
      suffix: decoded(after.slice(1)),
    },
  }
}

/** Every drawn character but the spaces, and where each stands in the page. */
interface Letters {
  at: { node: Text; offset: number }[]
  /** The letters a space, a line or a block's edge stands before. */
  gaps: Set<number>
  /** The letters a paragraph starts at; a table's cells read on as one line. */
  starts: Set<number>
  text: string
}

const CELL = 'td, th'
const BLOCK = `p, li, h1, h2, h3, h4, h5, h6, pre, blockquote, ${CELL}`

function lettersOf(root: HTMLElement): Letters {
  const at: Letters['at'] = []
  const gaps = new Set<number>()
  const starts = new Set<number>()
  let text = ''
  let block: Element | null = null
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (!(node instanceof Text) || node.parentElement?.closest('button')) continue
    const own = node.parentElement?.closest(BLOCK) ?? null
    if (own !== block) {
      gaps.add(at.length)
      if (!own?.matches(CELL) || !block?.matches(CELL)) starts.add(at.length)
    }
    block = own
    for (let offset = 0; offset < node.data.length; offset++) {
      const letter = node.data.charAt(offset)
      if (/\s/u.test(letter)) gaps.add(at.length)
      else {
        at.push({ node, offset })
        text += letter
      }
    }
  }
  return { at, gaps, starts, text }
}

/** Between the paragraphs of a passage's words, as Markdown parts them. */
const PARAGRAPH = '\n\n'

/**
 * A stretch of the letters as it reads, one space wherever something parts them, and
 * `paragraph` where one paragraph ends and another starts.
 */
function reads({ gaps, starts, text }: Letters, from: number, to: number, paragraph = ' '): string {
  let words = ''
  for (let index = Math.max(0, from); index < Math.min(to, text.length); index++) {
    if (words && gaps.has(index)) words += starts.has(index) ? paragraph : ' '
    words += text.charAt(index)
  }
  return words
}

function rangeOf({ at }: Letters, from: number, to: number): Range {
  const range = document.createRange()
  range.setStart(at[from].node, at[from].offset)
  range.setEnd(at[to - 1].node, at[to - 1].offset + 1)
  return range
}

/** The first letter `holds` is true of, once it is true for every letter after it. */
function firstWhere(count: number, holds: (index: number) => boolean): number {
  let low = 0
  let high = count
  while (low < high) {
    const middle = Math.floor((low + high) / 2)
    if (holds(middle)) high = middle
    else low = middle + 1
  }
  return low
}

/**
 * The selected passage of `root` as its words name it, or null where none are selected. `text`
 * keeps the passage's paragraphs apart; the place is told by the words alone.
 */
export function placeOf(
  root: HTMLElement,
  range: Range,
): { place: TextPlace; text: string } | null {
  const letters = lettersOf(root)
  const { at, text } = letters
  const before = (index: number) => range.comparePoint(at[index].node, at[index].offset) < 0
  const past = (index: number) => range.comparePoint(at[index].node, at[index].offset + 1) > 0
  const from = firstWhere(at.length, (index) => !before(index))
  const to = firstWhere(at.length, past)
  if (to <= from) return null
  const long = to - from > WHOLE
  return {
    text: reads(letters, from, to, PARAGRAPH),
    place: {
      prefix: reads(letters, from - CONTEXT, from),
      start: reads(letters, from, long ? from + EDGE : to),
      end: long ? reads(letters, to - EDGE, to) : '',
      suffix: reads(letters, to, Math.min(text.length, to + CONTEXT)),
    },
  }
}

function occurrences(text: string, words: string): number[] {
  const found: number[] = []
  for (let at = text.indexOf(words); at !== -1; at = text.indexOf(words, at + 1)) found.push(at)
  return found
}

/** The passage between the neighbours it had, where the words between them are others now. */
function changedPlace(text: string, prefix: string, suffix: string): [number, number] | null {
  if (!prefix || !suffix) return null
  let best: [number, number] | null = null
  for (const at of occurrences(text, prefix)) {
    const from = at + prefix.length
    const to = text.indexOf(suffix, from)
    if (to <= from || to - from > MAX_CHANGED) continue
    if (!best || to - from < best[1] - best[0]) best = [from, to]
  }
  return best
}

/**
 * The passage in what `root` draws now. The same words twice are told apart by their neighbours;
 * the same words elsewhere, beside none of the neighbours they had, are another passage.
 */
export function findPlace(root: HTMLElement, place: TextPlace): FoundPlace {
  const letters = lettersOf(root)
  const { text } = letters
  const [prefix, start, end, suffix] = [place.prefix, place.start, place.end, place.suffix].map(
    (words) => bare(words),
  )
  const found = occurrences(text, start).flatMap((from) => {
    const last = end ? text.indexOf(end, from + start.length) : from
    if (last === -1) return []
    const to = last + (end ? end.length : start.length)
    const near =
      Number(Boolean(prefix) && text.endsWith(prefix, from)) +
      Number(Boolean(suffix) && text.startsWith(suffix, to))
    return [{ from, near, to }]
  })
  let best = found.at(0)
  for (const one of found) if (best && one.near > best.near) best = one
  if (best && (best.near || found.length === 1))
    return { status: 'found', range: rangeOf(letters, best.from, best.to) }
  const changed = changedPlace(text, prefix, suffix)
  return changed
    ? { status: 'changed', range: rangeOf(letters, ...changed) }
    : { status: 'missing', range: null }
}

/** The most of a passage a quote repeats: the address leads to the rest. */
const QUOTED = 600
const LABELLED = 48
/** The most of a passage a task made from it repeats, its statement until somebody edits it. */
export const TASK_QUOTED = 4000
const TITLED = 100
/** A first sentence shorter than this is likely an abbreviation's dot. */
const SENTENCE = /^.{16,}?[.!?…](?=\s)/u
const cutAt = (text: string, most: number) =>
  text.length > most ? `${text.slice(0, most).trimEnd()}…` : text

/** A Markdown link to a place, named by where it stands and the passage's first words. */
export function placeLink(where: string, text: string, address: string): string {
  const words = text ? ` · «${cutAt(text.replaceAll(PARAGRAPH, ' '), LABELLED)}»` : ''
  const label = (where + words).replaceAll(/[\\[\]*_`]/gu, String.raw`\$&`)
  return `[${label}](${address})`
}

/** A passage as a Markdown quote, its paragraphs in one. */
export const asQuote = (text: string) => text.replaceAll(/^/gmu, '> ').replaceAll(/ $/gmu, '')

/** The passage quoted, with the link to it under the quote; what is said about it follows. */
export function quoted(text: string, link: string, most = QUOTED): string {
  return [...(text ? [asQuote(cutAt(text, most)), '>'] : []), `> ${link}`, '', ''].join('\n')
}

/**
 * A title for a task made from a passage: its first paragraph where that is short, else the
 * paragraph's first sentence, else as many of its whole words as a title holds.
 */
export function passageTitle(text: string): string {
  const [first = ''] = text.split(PARAGRAPH, 1)
  const sentence = first.length > TITLED ? (SENTENCE.exec(first)?.[0] ?? first) : first
  if (sentence.length <= TITLED) return sentence.replace(/[.:;,]$/u, '')
  const cut = sentence.slice(0, TITLED)
  return `${cut.slice(0, cut.lastIndexOf(' ') + 1 || TITLED).trimEnd()}…`
}
