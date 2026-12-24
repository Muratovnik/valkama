/**
 * The opening of a long message, set apart from the rest of it.
 *
 * Several reports on one subject stood one under another as grey paragraphs of one weight, and
 * telling a repeat from a new result took reading each of them through. Whoever writes a report
 * says what it is about in its first sentence, so that sentence is drawn as the message's
 * heading. The words and their order stay as written: only the weight is the interface's.
 *
 * A message that opens with a heading or with bold words of its own already has one, and a
 * short message is read whole at a glance.
 */
import { blockWords, inlineWords } from '@/shared/lib/richText.ts'
import type { RichBlock, RichInline } from '@/shared/lib/richText.ts'

/** About three lines of the reading column: up to here a message needs no heading. */
const LONG_FROM = 240
/** Two lines at the most. Longer, a heading is a paragraph in bold. */
const LEAD_MOST = 140

const sentences = new Intl.Segmenter(undefined, { granularity: 'sentence' })
/** A full stop that ends a shortened word and not a sentence: "see p. 4", «см. раздел 4». */
const SHORTENED =
  /(?:^|[\s(«])(?:вкл|гл|др|см|ср|стр|рис|разд|табл|т|п|напр|cf|e\.g|etc|fig|i\.e|no|p|pp|vs)\.\s*$/iu

/** A sentence with no word in it, such as a bare date, names nothing: the next one goes with it. */
const NAMES = /\p{L}{3}/u

/** Where the first sentence ends in `words`, or its opening before a colon when it is long. */
function leadEnd(words: string): number {
  let end = 0
  for (const { segment } of sentences.segment(words)) {
    end += segment.length
    const said = words.slice(0, end)
    if (NAMES.test(said) && !SHORTENED.test(said)) break
  }
  end = words.slice(0, end).trimEnd().length
  if (end <= LEAD_MOST) return end
  const colon = words.slice(0, LEAD_MOST).search(/:\s/u)
  return colon < 0 ? 0 : colon + 1
}

/** The nodes up to `length` characters and those after it; null when a link or code spans it. */
function split(nodes: readonly RichInline[], length: number): [RichInline[], RichInline[]] | null {
  let at = 0
  for (const [index, node] of nodes.entries()) {
    const end = at + inlineWords([node]).length
    if (end === length) return [nodes.slice(0, index + 1), nodes.slice(index + 1)]
    if (end > length) {
      if (node.kind !== 'text') return null
      const own = length - at
      return [
        [...nodes.slice(0, index), { kind: 'text', text: node.text.slice(0, own) }],
        [{ kind: 'text', text: node.text.slice(own) }, ...nodes.slice(index + 1)],
      ]
    }
    at = end
  }
  return null
}

export function withLead(blocks: RichBlock[]): RichBlock[] {
  const [first, ...rest] = blocks
  if (first?.kind !== 'paragraph' || first.children[0]?.kind === 'strong') return blocks
  const words = inlineWords(first.children)
  const all = rest.reduce((sum, block) => sum + blockWords(block).length, words.length)
  if (all < LONG_FROM) return blocks
  const end = leadEnd(words)
  const parts = end ? split(first.children, end) : null
  if (!parts) return blocks
  const [lead, after] = parts
  return [{ kind: 'paragraph', children: [{ kind: 'strong', children: lead }, ...after] }, ...rest]
}
