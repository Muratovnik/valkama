/**
 * The figures the overview of the Analytics page adds to the rest of the page, kept apart from
 * the words so a test can hold every number: when a rise is too steep for a share to mean
 * anything, and which values explain a change from the period before.
 */
import {
  amountBelowUnit,
  figureOf,
  lineChangeOf,
  measureOf,
  spentOf,
  unplacedBefore,
} from '@/pages/analytics/utils/usageFigures.ts'
import type { ComparedLine, Spent } from '@/pages/analytics/utils/usageFigures.ts'

import type { Measure } from '@/shared/api/analyticsAddress.ts'
import type { Usage } from '@/shared/api/analyticsApi.ts'

/**
 * A rise to this many times its base or more is said from the base it rose from, «from 2 min»,
 * and not as a share: a thousand percent says less than the two minutes it grew out of.
 */
const LITTLE_BASE = 10

/** Whether a figure rose from a base too little for a share: something before, and ten times it now. */
export function risenFromLittle(measure: Measure, now: Spent, before: Spent): boolean {
  const at = figureOf(measure, now)
  const was = figureOf(measure, before)
  return at !== null && was !== null && was > 0 && at >= LITTLE_BASE * was
}

/** A value that moved, and by how much, in the measure's own units: up above zero, down under. */
export interface MovedLine {
  by: number
  line: ComparedLine
}

/** How many values of a dimension the overview names: the few that explain most of a change. */
const NAMED = 3

/** A change as a dimension explains it: the values that moved most, and what the others came to. */
export interface ExplainedChange {
  moved: MovedLine[]
  /** What the change holds beyond the values named; null where the whole change is not known. */
  rest: number | null
}

/**
 * How much the period moved from the period before in a measure's own units (`measureOf`); null
 * where the period before was not read, or a side has no figure or only a part of one.
 */
export function periodChange(usage: Usage, measure: Measure): number | null {
  if (!usage.comparison) return null
  const now = spentOf(usage.total)
  const before = spentOf(usage.comparison.total)
  const { direction } = lineChangeOf(measure, now, before, unplacedBefore(usage))
  return direction === 'absent' || direction === 'unplaced'
    ? null
    : (measureOf(measure, now) ?? 0) - (measureOf(measure, before) ?? 0)
}

/**
 * The values that explain a change, by the amount in the measure's own units and not by share, so
 * a large project that grew a little outranks a small one that doubled. The three that moved most
 * of either way, one that moved the way the whole did among them, since that is what the change is
 * asked about; those that moved that way first, each way the largest first. What is left of
 * `change` beyond them is `rest`, so the parts always add up to it. A value with no figure on
 * either side, one that stayed the same by the tiles' own rule, one that moved by less than the
 * words count, or an account whose figure before is not known (`unplaced`) is not named.
 */
export function explainChange(
  lines: readonly ComparedLine[],
  measure: Measure,
  change: number | null,
): ExplainedChange {
  const all = lines
    .flatMap((line): MovedLine[] => {
      if (!line.before || !line.change) return []
      const { direction } = line.change
      if (direction === 'absent' || direction === 'same' || direction === 'unplaced') return []
      const by = (measureOf(measure, line.now) ?? 0) - (measureOf(measure, line.before) ?? 0)
      return amountBelowUnit(measure, Math.abs(by)) ? [] : [{ line, by }]
    })
    .sort(
      (left, right) =>
        Math.abs(right.by) - Math.abs(left.by) || (left.line.key < right.line.key ? -1 : 1),
    )
  const way = Math.sign(change ?? all.reduce((sum, one) => sum + one.by, 0))
  const along = (one: MovedLine) => Math.sign(one.by) === way
  const named = all.slice(0, NAMED)
  const leader = all.find((one) => along(one))
  if (leader && !named.includes(leader)) named.splice(-1, 1, leader)
  const moved = [...named.filter((one) => along(one)), ...named.filter((one) => !along(one))]
  if (change === null) return { moved, rest: null }
  const rest = change - moved.reduce((sum, one) => sum + one.by, 0)
  return { moved, rest: amountBelowUnit(measure, Math.abs(rest)) ? 0 : rest }
}
