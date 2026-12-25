/**
 * Where a term's matches stand in words the page draws, as ranges of their text.
 *
 * A find counts and walks its matches by the words of everything there is, drawn or not; the page
 * is only where the drawn ones are marked. The words are read as the reader sees them, run by run,
 * and nothing a reader does not see, the words kept for assistive technology alone included. In a
 * row of a list a run is an element that holds words, so no match spans two cells or two marks,
 * a title's pieces after each `/` (`slashBreaks.ts`) as one, and so its references and its code
 * (`textRuns.ts`). In a text a run is a paragraph, a list's item or a table's cell (`blockOf`), so
 * a phrase is found with one of its words in bold.
 */
import { occurrences } from '@/shared/lib/findMatches.ts'
import { fold, RUN_BREAK } from '@/shared/lib/textFold.ts'
import { runsHostOf } from '@/shared/ui/textRuns.ts'

/** Words in the row that are not on screen. */
const UNSEEN = '.visually-hidden, .facet-word-hidden'

/** The run a node of a row's words belongs to: the element that holds them. */
const holderOf = (parent: Element) => runsHostOf(parent) ?? parent.closest(':not(.slash-break)')

/** The run a node of a text's words belongs to: the block they are laid out in. */
export const blockOf = (parent: Element) =>
  parent.closest('p, li, h1, h2, h3, h4, h5, h6, td, th, pre, blockquote, dt, dd, div')

/** The text nodes of a row's words, run by run. */
function runsOf(row: Element, runOf: (parent: Element) => Element | null): Text[][] {
  const runs: Text[][] = []
  let holder: Element | null = null
  const walker = row.ownerDocument.createTreeWalker(row, NodeFilter.SHOW_TEXT)
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const text = node as Text
    const parent = text.parentElement
    if (!parent || parent.closest(UNSEEN)) continue
    const owner = runOf(parent)
    if (owner !== holder) {
      // The white space a template leaves between two elements is no run of words.
      if (!text.data.trim()) continue
      runs.push([])
      holder = owner
    }
    runs.at(-1)?.push(text)
  }
  return runs
}

/** The place in the page of a character of a row's text: its node and the offset in it. */
function placer(nodes: readonly Text[], starts: readonly number[]) {
  return (at: number, end: boolean): [Text, number] => {
    let index = 0
    // The node the character is in; for an end, the node the character before it is in.
    while (index + 1 < nodes.length && starts[index + 1] < at + (end ? 0 : 1)) index += 1
    return [nodes[index], at - starts[index]]
  }
}

/** The ranges a folded `term` matches in drawn words, in the order they read. */
export function rangesIn(row: Element, term: string, runOf = holderOf): Range[] {
  const nodes: Text[] = []
  const starts: number[] = []
  let source = ''
  for (const [index, run] of runsOf(row, runOf).entries()) {
    if (index) source += RUN_BREAK
    for (const node of run) {
      nodes.push(node)
      starts.push(source.length)
      source += node.data
    }
  }
  const folded = fold(source)
  const place = placer(nodes, starts)
  return occurrences(folded.text, term).map((at) => {
    const range = row.ownerDocument.createRange()
    range.setStart(...place(folded.starts[at], false))
    range.setEnd(...place(folded.ends[at + term.length - 1], true))
    return range
  })
}
