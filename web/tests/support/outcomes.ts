/** What the work came to, as the server answers it over made-up rows. */
import { ENDS } from '@/shared/api/outcomesApi.ts'
import type { Ended, Outcomes } from '@/shared/api/outcomesApi.ts'

export type OutcomeRow = Outcomes['days'][number]['rows'][number]

export const ended = (counts: Partial<Ended> = {}): Ended => ({
  completed: 0,
  review: 0,
  blocked: 0,
  cancelled: 0,
  filed: 0,
  ...counts,
})

export const outcomeRow = (reference: string, more: Partial<OutcomeRow> = {}): OutcomeRow => ({
  reference,
  title: `Work ${reference}`,
  goal_or_stage: false,
  came_to: 'completed',
  under: ended(),
  at: '2026-10-24T12:00:00Z',
  ...more,
})

/** The answer to a read's query: the rows given, by the reader's day, cut as the read asks. */
export function outcomesAnswer(rows: readonly OutcomeRow[], query: URLSearchParams): Outcomes {
  const space = query.get('space')
  const dayOf = ({ at }: OutcomeRow) =>
    new Date(Date.parse(at) + Number(query.get('utc_offset')) * 60_000).toISOString().slice(0, 10)
  const kept = rows.filter(({ reference }) => !space || reference.startsWith(`${space}-`))
  const days = [...new Set(kept.map((row) => dayOf(row)))].sort((a, b) => b.localeCompare(a))
  const asked = days.slice(0, Number(query.get('days')))
  return {
    interface_version: 'valkama-planning-api',
    days: asked.map((day) => {
      const all = kept.filter((row) => dayOf(row) === day)
      const shown = query.getAll('whole').includes(day)
        ? all
        : all.slice(0, Number(query.get('rows')))
      const count = (end: (typeof ENDS)[number]) =>
        all.reduce((sum, row) => sum + row.under[end] + Number(row.came_to === end), 0)
      return {
        day,
        ended: ended(Object.fromEntries(ENDS.map((end) => [end, count(end)]))),
        rows: shown,
        left: all.length - shown.length,
      }
    }),
    more: days.length > asked.length,
  }
}
