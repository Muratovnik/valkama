/**
 * Text as a search compares it, so every search of the interface finds the same
 * words for the same term: the list's find, the work filter and each list's own
 * search field.
 *
 * A term matches as the browser's find matches, in the reader's terms: case
 * does not count, and neither does white space beyond one space. A Latin letter
 * is itself without its marks, so «cafe» finds «café». «ё» is «е», because
 * Russian writes either for it, and a stress written over a Cyrillic vowel does
 * not count, so «заметка» finds «заме́тка». A Cyrillic letter a mark makes is
 * itself, though: «й» is not «и» and «ї» is not «і», and folding every mark
 * away, as the browser does, made «мои» find «мой». A letter written apart from
 * its mark is the letter written whole.
 *
 * reka-ui's `useFilter` was not taken: it compares with an English
 * `Intl.Collator`, which reads «й» as «и», and gives no place of a match.
 */

/** Stands between two runs of words, so no match spans two of them. */
export const RUN_BREAK = '\u0000'

/** A text as it is compared, and where each of its characters came from. */
export interface Folded {
  /** Where the source behind each character of `text` ends. */
  ends: number[]
  /** Where it starts. */
  starts: number[]
  text: string
}

/** A character and the marks written after it; a mark with nothing before it alone. */
const CLUSTER = /\P{M}\p{M}*|\p{M}+/gu
const LATIN = /^\p{Script=Latin}/u
const CYRILLIC = /^\p{Script=Cyrillic}/u
const SPACE = /^\s/u
const MARKS = /\p{M}/gu

/** One letter and its marks, as a search compares them (see above). */
function foldCluster(cluster: string): string {
  if (LATIN.test(cluster)) return cluster.toLowerCase().normalize('NFD').replaceAll(MARKS, '')
  const composed = cluster.normalize('NFC')
  if (!CYRILLIC.test(composed)) return composed.toLowerCase()
  // The letter with the marks that make it one, «й»; a stress makes none, and goes.
  const letter = String.fromCodePoint(composed.codePointAt(0) ?? 0).toLowerCase()
  return letter === 'ё' ? 'е' : letter
}

/** Hands each folded piece of `source` to `put`, with the source range behind it. */
function walk(source: string, put: (part: string, start: number, end: number) => void) {
  // Where a run of spaces began that no word has followed yet; -1 for none.
  let space = -1
  let started = false
  for (const match of source.matchAll(CLUSTER)) {
    const [cluster] = match
    const start = match.index
    const end = start + cluster.length
    if (cluster.startsWith(RUN_BREAK)) {
      put(RUN_BREAK, start, end)
      space = -1
      started = false
    } else if (SPACE.test(cluster)) {
      if (started && space < 0) space = start
    } else {
      if (space >= 0) put(' ', space, space + 1)
      space = -1
      started = true
      put(foldCluster(cluster), start, end)
    }
  }
}

/**
 * A text as a search compares it (see above), with where each character came
 * from. A run of white space is one space and there is none at either edge of a
 * run of words; `RUN_BREAK` stays, so a term never spans two runs.
 */
export function fold(source: string): Folded {
  const folded: Folded = { ends: [], starts: [], text: '' }
  walk(source, (part, start, end) => {
    folded.text += part
    for (let unit = 0; unit < part.length; unit += 1) {
      folded.starts.push(start)
      folded.ends.push(end)
    }
  })
  return folded
}

/** The text of `fold`, without where its characters came from. */
function foldedText(source: string): string {
  let text = ''
  walk(source, (part) => {
    text += part
  })
  return text
}

/** The term as it is looked for: folded, as one run. */
export function termOf(input: string): string {
  return foldedText(input.replaceAll(RUN_BREAK, ' '))
}

/** Whether `text` holds a term `termOf` made; an empty term is held by every text. */
export function holdsTerm(text: string, term: string): boolean {
  return !term || foldedText(text).includes(term)
}
