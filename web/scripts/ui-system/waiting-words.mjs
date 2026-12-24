/**
 * A wait is drawn, not written: the outline of what is being read stands in its place
 * (`WaitPlace`, `WaitBlock`, `PlatformStatePanel`), and the one word for it is said to a screen
 * reader by those.
 *
 * Sixteen sentences had come to say that something was loading, each in its own place and with
 * its own delay or none. So only `shared/ui/wait` reads the word, and no message begins as such
 * a sentence does. A place that has to say the word itself, or a message that says something else
 * in those words, is registered below by file with the reason; a registered one that is gone is
 * refused too.
 */
export const WAITING_WORDS = new Map([
  [
    'entities/work-item/composables/useWorkItemPreviewWords.ts',
    "the reference's own description for a screen reader, while its card is read",
  ],
  [
    'widgets/work-item-inspector/components/AgentSessionUsage.vue',
    "a wait drawn as the cells of the table it stands in, so its word is the table's",
  ],
])

const OWNER = 'shared/ui/wait/'
const WORD = /platform\.states\.loading/u
const SENTENCE =
  /:\s*['"](?:Загру(?:зка|жаем|жается)|Чита(?:ем|ется)|Ищ(?:ем|у)(?![а-яё])|Loading\b)/u
/** The word itself, where every message of the platform stands. */
const WORD_FILE = 'shared/i18n/platformMessages.ts'

/** `WaitPlace` told to wait for good: it goes the moment its host's own condition does. */
const PLACE = /<WaitPlace\b[^>]*>/gu
const FOR_GOOD = /\swaiting(?=[\s/>])/u

/** What a file does that only the shared wait may do, or nothing. */
function ownWait({ file, source }) {
  if (file.startsWith(OWNER)) return ''
  if ([...source.matchAll(PLACE)].some(([tag]) => FOR_GOOD.test(tag)))
    return 'takes WaitPlace away itself, so a wait just shown flashes: bind `waiting` and stand the content inside'
  if (WORD.test(source.replaceAll(/\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gmu, '')))
    return 'says the waiting word itself'
  if (file !== WORD_FILE && file.includes('i18n/') && SENTENCE.test(source))
    return 'writes a sentence of its own for a wait'
  return ''
}

export function scanWaitingWords(sources, registered = WAITING_WORDS) {
  const violations = []
  const gone = new Set(registered.keys())
  for (const entry of sources) {
    const found = ownWait(entry)
    if (!found) continue
    gone.delete(entry.file)
    if (registered.has(entry.file)) continue
    violations.push(
      `${entry.file}: ${found}; draw the wait with WaitPlace, WaitBlock or PlatformStatePanel (shared/ui/wait), or register the file in waiting-words.mjs with the reason`,
    )
  }
  for (const file of gone) violations.push(`${file}: registered as saying its own wait, and gone`)
  return violations
}
