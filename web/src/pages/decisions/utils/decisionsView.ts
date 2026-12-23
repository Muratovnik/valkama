/**
 * The view of the Agent decisions page and its address: the period — today, this week, the past
 * four weeks or days of the reader's own (`periodDays`) — the group of decisions, those worth
 * checking until another is chosen, and one participation point of the group, or every one. The
 * space and the project are the scope choice's, never the page's. An address that names a point
 * and no group is of the group the point stands in, so a link made before the groups reads the
 * same decisions.
 *
 * The read is asked for the period's two moments with their offset, both ends taken in.
 */
import type { DecisionPoint } from '@/shared/api/planningDecisionPoints.ts'
import { COMMISSIONED_POINTS, DECISION_POINTS } from '@/shared/api/planningDecisionPoints.ts'
import {
  dayFrom,
  momentAtOffset,
  presetStart,
  readPeriod,
  writePeriod,
} from '@/shared/lib/periodDays.ts'
import type { PeriodView } from '@/shared/lib/periodDays.ts'
import { stateAcrossScopes } from '@/shared/lib/routeState.ts'

const commissioned = new Set<DecisionPoint>(COMMISSIONED_POINTS)

export const DECISION_GROUPS = ['review', 'commissioned', 'all'] as const
export type DecisionGroup = (typeof DECISION_GROUPS)[number]

/** The points of each group: what the agents chose themselves, work the owner gave, or both. */
export const GROUP_POINTS: Record<DecisionGroup, readonly DecisionPoint[]> = {
  review: DECISION_POINTS.filter((point) => !commissioned.has(point)),
  commissioned: DECISION_POINTS.filter((point) => commissioned.has(point)),
  all: DECISION_POINTS,
}

export interface DecisionsView extends PeriodView {
  group: DecisionGroup
  /** The point of the group the decisions are of; null for every one. */
  point: DecisionPoint | null
}

/** The period a view stands at until the reader chooses another. */
const DEFAULT_PERIOD = 'week'

/** A moment at the browser's clock with its offset, to the second: `2030-03-04T10:00:00+03:00`. */
const stamp = (at: Date) => momentAtOffset(at.getTime())

/** The group an address that names none is of. */
const groupOf = (point: DecisionPoint | null): DecisionGroup =>
  point !== null && commissioned.has(point) ? 'commissioned' : 'review'

/** The view an address holds; what it does not hold, or holds wrongly, is the default's. */
export function readView(state: Readonly<Record<string, string | number | boolean>> | undefined) {
  const point = DECISION_POINTS.find((value) => value === state?.point) ?? null
  const named = DECISION_GROUPS.find((value) => value === state?.group)
  const group =
    named && (point === null || GROUP_POINTS[named].includes(point)) ? named : groupOf(point)
  return { ...readPeriod(state, DEFAULT_PERIOD), group, point } satisfies DecisionsView
}

/** The period and the point mean the same in every scope; an open event does not. */
export const decisionsAcrossScopes = stateAcrossScopes('period', 'from', 'to', 'group', 'point')

/** The address of a view: only what differs from the default. */
export function writeView(view: DecisionsView): Record<string, string> {
  return {
    ...writePeriod(view, DEFAULT_PERIOD),
    ...(view.group === groupOf(view.point) ? {} : { group: view.group }),
    ...(view.point ? { point: view.point } : {}),
  }
}

/**
 * The two moments a view's period is read between, at `now`: a preset from its midnight up to
 * now, the reader's own days whole. Null for days of the reader's own not yet both chosen, or the
 * wrong way round.
 */
export function periodBounds(view: PeriodView, now: Date): { from: string; to: string } | null {
  if (view.period === 'custom') {
    if (!view.from || !view.to || view.to < view.from) return null
    const last = dayFrom(view.to)
    last.setHours(23, 59, 59)
    return { from: stamp(dayFrom(view.from)), to: stamp(last) }
  }
  return { from: stamp(presetStart(view.period, now)), to: stamp(now) }
}
