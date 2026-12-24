/**
 * Whose remark a remark on a plan is: the open tasks a section of the plan is worked in.
 *
 * A task raised from a plan names its section in `source`, `docs/plan.md#kb:a7f3`. The section
 * nearest the passage comes first, then the ones round it; then the tasks that only name the
 * document somewhere in their text, among them the card it was opened from. Under way comes
 * before not started, and a goal or stage last, since nobody holds one and hears of it.
 */
import { openPlanningWorkItemsNaming } from '@/shared/api/planningSearchApi.ts'
import type { NamingWorkItem } from '@/shared/api/planningSearchApi.ts'

export interface SectionTasks {
  /** They work on the section the passage stands in, the one to take the remark first. */
  leading: NamingWorkItem[]
  naming: NamingWorkItem[]
}

const slashes = (path: string) => path.replaceAll('\\', '/').toLowerCase()

/** The nearest section `source` names, counted from the passage outwards; -1 for none of them. */
function sectionOf(source: string, path: string, anchors: readonly string[]): number {
  const [file = '', anchor = ''] = source.split('#', 2)
  return slashes(file) === slashes(path) ? anchors.indexOf(anchor) : -1
}

const standing = ({ state }: NamingWorkItem) => {
  if (!state) return 2
  return state.category === 'active' ? 0 : 1
}

/** `anchors` are the `kb:` anchors over the passage, the nearest first. */
export function rankSectionTasks(
  items: readonly NamingWorkItem[],
  path: string,
  anchors: readonly string[],
): SectionTasks {
  const ranked = items
    .map((item) => ({ item, section: sectionOf(item.source, path, anchors) }))
    .sort((one, other) => one.section - other.section || standing(one.item) - standing(other.item))
  return {
    leading: ranked.filter(({ section }) => section !== -1).map(({ item }) => item),
    naming: ranked.filter(({ section }) => section === -1).map(({ item }) => item),
  }
}

export async function readSectionTasks(
  path: string,
  anchors: readonly string[],
  signal: AbortSignal,
): Promise<SectionTasks> {
  return rankSectionTasks(await openPlanningWorkItemsNaming(path, signal), path, anchors)
}
