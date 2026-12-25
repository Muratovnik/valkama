/**
 * A day of a card's history as its reader takes it in: who, once over all they did in a row, then
 * a line for each event. What an event is called and when it was stand on a line only where they
 * differ from the line over it, so ten conditions ticked in one write are ten conditions and not
 * ten names of the same event, ten signatures and ten times.
 */
import type { ActivityEntry } from '@/widgets/work-item-inspector/utils/inspectorActivity.ts'

interface HistoryRow {
  entry: ActivityEntry
  /** The line says what the event is called. */
  named: boolean
  /** The line says when it was. */
  timed: boolean
}

export interface HistoryRun {
  entry: ActivityEntry
  key: string
  rows: HistoryRow[]
}

/** Who made an entry: the session and its agent where they are proved, else the signature. */
export const makerOf = ({ agent, author, session }: ActivityEntry) =>
  session ? `${session} ${agent}` : author

export function historyRuns(
  entries: readonly ActivityEntry[],
  words: { title: (entry: ActivityEntry) => string; when: (entry: ActivityEntry) => string },
): HistoryRun[] {
  const runs: HistoryRun[] = []
  for (const entry of entries) {
    const run = runs.at(-1)
    const before = run?.rows.at(-1)?.entry
    if (!run || !before || makerOf(before) !== makerOf(entry)) {
      runs.push({ entry, key: entry.key, rows: [{ entry, named: true, timed: true }] })
      continue
    }
    run.rows.push({
      entry,
      named: words.title(before) !== words.title(entry),
      timed: words.when(before) !== words.when(entry),
    })
  }
  return runs
}
