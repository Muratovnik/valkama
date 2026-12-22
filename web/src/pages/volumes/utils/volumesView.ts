/**
 * The view of the Volumes page and its address: the period — today, this week, the past four
 * weeks or days of the reader's own — the filter of its tasks, kinds and labels, every task
 * when neither is chosen, and the section shown. The space and the project are the context
 * bar's, never the page's.
 *
 * The read is asked for the period's days as `periodDays` names them, so today is read whole.
 */
import { readWorkFilter, writeWorkFilter } from '@/entities/work-item/utils/workFilter.ts'

import { workLabel } from '@/shared/api/planningText.ts'
import { TASK_KINDS } from '@/shared/api/volumesReadApi.ts'
import type { TaskKind } from '@/shared/api/volumesReadApi.ts'
import { readPeriod, writePeriod } from '@/shared/lib/periodDays.ts'
import type { PeriodView } from '@/shared/lib/periodDays.ts'
import { stateAcrossScopes } from '@/shared/lib/routeState.ts'

export const SECTIONS = ['goals', 'outside', 'flow', 'estimates'] as const
export type Section = (typeof SECTIONS)[number]
export type ShownSection = Section | 'all'

export interface VolumesView extends PeriodView {
  kinds: TaskKind[]
  labels: string[]
  /** The section the reader chose; null while none is, and the page shows what the work calls for. */
  section: ShownSection | null
}

/** A label belongs to the space it was chosen in; the rest means the same in every scope. */
export const volumesAcrossScopes = stateAcrossScopes('period', 'from', 'to', 'kind', 'section')

const DEFAULT_PERIOD = 'week'
const tasks = new Set<string>(TASK_KINDS)
type RouteState = Readonly<Record<string, string | number | boolean>>

function labelFits(label: string) {
  return workLabel.safeParse(label).success
}

/** A singular label in an old link is literal, even if it contains a comma. */
export function readView(state: RouteState | undefined): VolumesView {
  const filter = readWorkFilter(state)
  const kinds = (filter.kind ?? []).filter((value): value is TaskKind => tasks.has(value))
  const labels =
    typeof state?.label === 'string' && labelFits(state.label)
      ? [state.label]
      : (filter.labels ?? []).filter((label) => labelFits(label))
  const section = (['all', ...SECTIONS] as const).find((value) => value === state?.section) ?? null
  return { ...readPeriod(state, DEFAULT_PERIOD), kinds, labels, section }
}

/** Work's encoder escapes commas, operators and literal percent signs in a list. */
export function taskFilter(view: Pick<VolumesView, 'kinds' | 'labels'>) {
  return writeWorkFilter(
    undefined,
    { text: '', kind: view.kinds, labels: view.labels },
    Number.MAX_SAFE_INTEGER,
  )
}

export function writeView(view: VolumesView): Record<string, string> {
  const { state } = taskFilter(view)
  const result: Record<string, string> = { ...writePeriod(view, DEFAULT_PERIOD) }
  if (typeof state.kind === 'string') result.kind = state.kind
  if (view.labels.length === 1) result.label = view.labels[0]
  else if (typeof state.labels === 'string') result.labels = state.labels
  if (view.section) result.section = view.section
  return result
}
