import { capital } from '@/features/input-requests/utils/answerWords.ts'
import type { RecommendedAnswer } from '@/features/input-requests/utils/questionRecord.ts'

/** What stands first in the list, by the option approved: what is refused, then what waits. */
const ORDER = ['drop', 'later', 'do']
/** The deed that names a section, in the words the buttons already use for it. */
const DEEDS: Record<string, string> = {
  drop: 'requests.kinds.deeds.triage.drop',
  later: 'requests.kinds.deeds.triage.later',
  do: 'requests.kinds.deeds.return.do',
}

export interface RecommendedSection<Row> {
  /** What comes of every row of it, where that is one and the same; the rows say it otherwise. */
  effect: string
  /** The option its rows approve, or '' for the questions of a choice. */
  option: string
  rows: Row[]
}

function place(option: string) {
  if (!option) return ORDER.length + 1
  return ORDER.includes(option) ? ORDER.indexOf(option) : ORDER.length
}

/**
 * The rows of the list by what comes of them: not to do, put off, taken on, any other change an
 * agent proposes, and last the questions of a choice. Each keeps the order the list gave it.
 */
export function recommendedSections<Row extends { answer: RecommendedAnswer }>(
  rows: readonly Row[],
): RecommendedSection<Row>[] {
  const byOption = new Map<string, Row[]>()
  for (const row of rows) {
    const { approved } = row.answer
    const option = approved ? String(Object.values(approved.answer)[0]) : ''
    byOption.set(option, [...(byOption.get(option) ?? []), row])
  }
  return [...byOption]
    .sort(([a], [b]) => place(a) - place(b))
    .map(([option, grouped]) => {
      const [effect = '', ...others] = new Set(
        grouped.map(({ answer }) => answer.approved?.effect ?? ''),
      )
      return { option, rows: grouped, effect: others.length ? '' : effect }
    })
}

/** The words of a section's heading; the questions of a choice take their kind's. */
export function sectionDeed(
  { option, rows }: RecommendedSection<{ answer: RecommendedAnswer }>,
  t: (key: string) => string,
): string {
  if (!option) return t('requests.kinds.choice')
  const key = DEEDS[option]
  return key ? capital(t(key)) : (rows[0]?.answer.approved?.deed ?? '')
}
