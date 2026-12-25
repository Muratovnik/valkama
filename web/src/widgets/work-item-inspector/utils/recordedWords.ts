/**
 * What the short machine lines of a card's own bookkeeping say to a reader: whose claim ended and
 * why, whose was taken over, a condition and the list that replaced another, a commit, a check a
 * write was carried past, a goal waiting to be confirmed and who asked for a move.
 *
 * A line of any other shape is said as recorded.
 */
import type { CountedTranslate } from '@/widgets/work-item-inspector/utils/workEventWords.ts'

import type { WorkItem } from '@/shared/api/planningModel.ts'
import { LAPSE_REASONS } from '@/shared/api/planningRecordRules.ts'
import { actorName, actorSession } from '@/shared/lib/actor.ts'

type Commits = NonNullable<WorkItem['commits']>

/** As much of a condition as the server records, in code points (`model.STEP_DETAIL_LIMIT`). */
const STEP_CUT = 120
const SHORT_HASH = 9
const EXPIRED = new RegExp(`^(${LAPSE_REASONS.join('|')}): ([\\s\\S]+)$`, 'u')
const ASKED = /(?:^|; |: )as asked by ([\s\S]+)$/u
const CHECKS = new Set([
  'acceptance',
  'checklist',
  'checklist_claim',
  'checklist_discard',
  'claim',
  'executor',
  'person_spoke',
  'summary',
])

/** Names a holder by what its record was signed with: by its conversation, where it is known. */
export type HolderNamer = (raw: string) => string

/** Whose claim ended: nothing where its own holder gave it back, which the row says already. */
export function releasedWords(
  detail: string,
  by: { author?: string; session?: string },
  t: CountedTranslate,
  nameHolder: HolderNamer = actorName,
) {
  const [, reason, holder] = EXPIRED.exec(detail) ?? []
  if (reason && holder) return t(`history.event.expired.${reason}`, { who: nameHolder(holder) })
  const own = detail === by.author || (Boolean(by.session) && actorSession(detail) === by.session)
  return !detail || own ? '' : t('history.event.heldBy', { who: nameHolder(detail) })
}

export function takenOverWords(
  detail: string,
  t: CountedTranslate,
  nameHolder: HolderNamer = actorName,
) {
  return detail ? t('history.event.heldBy', { who: nameHolder(detail) }) : ''
}

/** A condition as recorded: its first words, an ellipsis where the server cut them. */
export function conditionWords(detail: string) {
  const [, kept] = /^\{"item_id":.*?"text":("(?:[^"\\]|\\.)*")\}$/u.exec(detail) ?? []
  const text = kept ? String(JSON.parse(kept)) : detail
  return Array.from(text).length >= STEP_CUT ? `${text.trimEnd()}…` : text
}

/**
 * `5`, `5, clarified 1, 2`, `5, following question ID` and any of them with `: why`. The ids
 * of the conditions an agent added (`5, added 1a2b3c4d`) say nothing to a reader.
 */
export function conditionsWords(detail: string, t: CountedTranslate) {
  const [, count, clarified, followed, why] =
    /^(\d+)(?:, added [0-9a-f]{8}(?: [0-9a-f]{8})*)?(?:, clarified (\d+(?:, \d+)*))?(?:, following question (\S+?))?(?:: ([\s\S]+))?$/u.exec(
      detail,
    ) ?? []
  if (count === undefined) return detail
  const n = Number(count)
  const said = [
    t('history.event.conditionCount', { n }, n),
    clarified && t('history.event.clarified', { places: clarified }),
    followed && t('history.event.byAnswer'),
  ].filter(Boolean)
  return [said.join(' · '), why].filter(Boolean).join(' — ')
}

/** A commit by its start and, where the card has it, its subject; its project where it has not. */
function commitName(hash: string, project: string, commits: Commits) {
  const known = commits.find((commit) => commit.hash === hash)
  return `\`${hash.slice(0, SHORT_HASH)}\` ${known?.subject || project}`
}

/** `project hash`, or `project old -> new` for a commit made again. */
export function commitWords(detail: string, commits: Commits) {
  const [, project = '', hash = '', next] =
    /^(\S+) ([0-9a-f]{40,64})(?: -> ([0-9a-f]{40,64}))?$/u.exec(detail) ?? []
  if (!hash) return detail
  if (!next) return commitName(hash, project, commits)
  return `\`${hash.slice(0, SHORT_HASH)}\` → ${commitName(next, project, commits)}`
}

/** The checks a write was carried past, each in words. */
export function checksWords(detail: string, t: CountedTranslate) {
  return detail
    .split('; ')
    .map((check) => (CHECKS.has(check) ? t(`history.event.check.${check}`) : check))
    .join('; ')
}

/** What the confirmer of a goal is told: what left it, and that its description is the check. */
export function confirmationWords(detail: string, t: CountedTranslate) {
  return detail
    .split('; ')
    .map((part) => {
      if (part === 'no steps: check it against its description')
        return t('history.event.noConditions')
      const [, how, which] = /^(moved out|cancelled) (.+)$/u.exec(part) ?? []
      if (!how) return part
      return t(`history.event.${how === 'cancelled' ? 'leftCancelled' : 'leftMoved'}`, { which })
    })
    .join('; ')
}

/** Whether a closing summary took an earlier one's place; nothing else is recorded of it. */
export function summaryWords(detail: string, t: CountedTranslate) {
  if (detail === '{"replaced":true}') return t('history.event.summaryReplaced')
  return detail === '{"replaced":false}' ? '' : detail
}

/** A note with who asked for the move taken off its end, and that name. */
export function askedApart(note: string) {
  const [tail, who] = ASKED.exec(note) ?? []
  return tail === undefined || who === undefined
    ? { note, asker: '' }
    : { note: note.slice(0, note.length - tail.length), asker: actorName(who) }
}
