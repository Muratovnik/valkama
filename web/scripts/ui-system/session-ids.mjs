/**
 * A session's id stands on its card alone.
 *
 * A session is named by its conversation (`SessionLink`), and its id is on the card that name
 * brings up. Before that, eleven places printed the start of an id beside a copy button, each its
 * own way, so one task's card showed four of them in a column and a reader had to tell
 * conversations apart by eight letters. So no other file may import the id's copy button
 * (`SessionCopy.vue`), nor the cut that prints its start (`sessionStart` of `actor.ts`).
 *
 * A place that needs one is registered below by file, with its reason; a registered one that is
 * gone is refused too, so the register says what the tree holds.
 */

/** The button, the cut, and the card both are for. */
const OWNERS = new Set([
  'features/session-open/SessionCard.vue',
  'shared/lib/actor.ts',
  'shared/ui/SessionCopy.vue',
])

export const SESSION_IDS = new Map([
  [
    'features/session-open/SessionContext.vue',
    'the panel a session is looked up in by its id: the id is what the person typed',
  ],
  [
    'features/session-open/TranscriptChildren.vue',
    'several subagents of one kind carry one label, and the start of the id tells them apart',
  ],
  [
    'features/session-open/TranscriptPanel.vue',
    'the head of the conversation itself, where no name of it brings a card up',
  ],
  [
    'shared/ui/TimelineTracks.vue',
    'a row of a grid with one tab stop: a name that brings a card up would be a second one',
  ],
])

/** An import of the button, or of the cut among other names. */
const TAKEN =
  /\bimport\b[^;'"]*?\bfrom\s*['"][^'"]*\/SessionCopy\.vue['"]|\bimport\s*\{[^}]*\bsessionStart\b[^}]*\}/u

export function scanSessionIds(sources, registered = SESSION_IDS) {
  const violations = []
  const gone = new Set(registered.keys())
  for (const { file, source } of sources) {
    if (OWNERS.has(file) || !TAKEN.test(source)) continue
    gone.delete(file)
    if (registered.has(file)) continue
    violations.push(
      `${file}: shows or copies a session's id; name the session through SessionLink (shared/ui/SessionLink.vue), whose card holds the id, or register the file in session-ids.mjs with why it cannot`,
    )
  }
  for (const file of gone)
    violations.push(`${file}: registered as showing a session's id, and gone`)
  return violations
}
