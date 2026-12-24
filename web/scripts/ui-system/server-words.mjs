/**
 * The service's own words for a failure do not reach the screen by themselves.
 *
 * They are English and written for an agent, and a component that drew `error.message` put them
 * in the middle of a Russian screen; the class was fixed at one place and stood at a dozen others.
 * `writeFailure` (`entities/work-item/utils/writeFailure.ts`) words a failure in the reader's
 * language and keeps the service's answer beside it, for `FailureAnswer` to show on request. So
 * outside the API boundary (`shared/api`), which reads an answer into an error, no file may read
 * the text of an error or a refusal.
 *
 * A place that needs the text for something other than drawing it is registered below by file,
 * with what it does with it; a registered one that is gone is refused too, so the register says
 * what the tree holds.
 */

import { uncommented } from './comments.mjs'

const BOUNDARY = 'shared/api/'

export const SERVER_WORDS = new Map([
  ['app/composables/useModuleRouteAuthority.ts', 'read for whether there is one, never drawn'],
  ['entities/work-item/utils/writeFailure.ts', 'the one place that words them'],
  [
    'features/input-requests/composables/useRequestWrites.ts',
    'still drawn as it came, after the sentence of a refused answer: to be worded',
  ],
  ['features/space-window/useSpaceWindowForm.ts', 'the answer kept beside a general sentence'],
  ['features/work-item-closing/openedUnder.ts', 'the references in it, never its sentence'],
  [
    'pages/settings/composables/useParticipation.ts',
    'still drawn as it came, under a refused setting: to be worded',
  ],
  [
    'pages/settings/composables/useSeenAccounts.ts',
    'still drawn as it came, beside the source that failed: to be worded',
  ],
  [
    'widgets/work-item-inspector/utils/useInspectorWrites.ts',
    'worded by InspectorRefusal, and sent back as the refusal an override answers',
  ],
])

/** What an error or a refusal is called where nothing in the file says that it is one. */
const USUAL = ['cause', 'err', 'error', 'error_', 'failure', 'refusal']
/** What a file calls what it caught, whole or as text. */
const CAUGHT = [/\bcatch\s*\(\s*([\w$]+)/gu, /\.catch\(\s*\(?\s*([\w$]+)/gu]
/** What it takes without a type, and what it reads a refusal into. */
const TAKEN = [
  /\(\s*([\w$]+)\s*:\s*unknown\s*\)/gu,
  /\b(?:const|let)\s+([\w$]+)\s*=\s*[\w$]*[rR]efusal\s*\(/gu,
]
/** A refusal read on the spot: its text, or a reader that gives the text itself. */
const ON_THE_SPOT = /\b[\w$]*[rR]efusal\s*\([^()]*\)\s*(?:\??\.\s*(?:message|detail)\b|\?\?)/u

const namesOf = (source, patterns) =>
  patterns.flatMap((pattern) => [...source.matchAll(pattern)].map(([, name]) => name))
const oneOf = (names) => {
  const words = [...new Set(names)].map((name) => name.replaceAll('$', String.raw`\$`))
  return String.raw`(?<![\w$.])(?:${words.join('|')})`
}

function readsWords(source) {
  const caught = namesOf(source, CAUGHT)
  const any = oneOf([...USUAL, ...caught, ...namesOf(source, TAKEN)])
  const reads = [
    String.raw`${any}\s*(?:as\s+\w+\s*\)\s*)?\??\.\s*(?:message|detail)\b(?!\s*\()`,
    String.raw`\{[^{}=]*\b(?:message|detail)\b[^{}=]*\}\s*=\s*${any}\b`,
  ]
  if (caught.length) reads.push(String.raw`(?:\bString\(|\$\{)\s*${oneOf(caught)}\s*[)}]`)
  return ON_THE_SPOT.test(source) || new RegExp(reads.join('|'), 'u').test(source)
}

export function scanServerWords(sources, registered = SERVER_WORDS) {
  const violations = []
  const gone = new Set(registered.keys())
  for (const { file, source } of sources) {
    if (file.startsWith(BOUNDARY) || file.endsWith('.css')) continue
    // The parse that takes comments out is the slow part, and most files have nothing to find.
    if (!readsWords(source) || !readsWords(uncommented(file, source))) continue
    gone.delete(file)
    if (registered.has(file)) continue
    violations.push(
      `${file}: reads the service's own words for a failure, which are English; say it through writeFailure (entities/work-item/utils/writeFailure.ts) and draw FailureAnswer beside it, or register the file in server-words.mjs with what it does with them`,
    )
  }
  for (const file of gone)
    violations.push(`${file}: registered as reading the service's words, and gone`)
  return violations
}
