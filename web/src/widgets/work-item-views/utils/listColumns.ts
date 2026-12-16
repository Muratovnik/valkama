/**
 * The list's columns: what each sorts by, and which of them give way to the
 * title when the list is too narrow to stand them all side by side.
 *
 * «Goal and stage» names the containers a row stands under, the goal first. A tree
 * shows them by where it puts the row, so the list grouped by goal does not draw it
 * (`drawnColumns`); the flat list and the list by project do. «Project» names the
 * projects a row changes where its space has several and the view narrows to none, the
 * rule of a tile's project mark; the list by project names it by its group and does not.
 *
 * A column that gives way is not dropped. Its value moves under the title as
 * a fact and its sort into the title's heading, so the row still says it and
 * the list can still be ordered by it.
 */
import { holderRef } from '@/entities/work-item/utils/facets.ts'
import { goalPath } from '@/entities/work-item/utils/workTree.ts'

import { PRIORITIES } from '@/shared/api/planningModel.ts'
import type { WorkItemBrief } from '@/shared/api/planningModel.ts'
import { collatorOf } from '@/shared/lib/collator.ts'
import type { StandingItem } from '@/shared/lib/standing.ts'

export type SortKey =
  | 'reference'
  | 'title'
  | 'goal'
  | 'project'
  | 'state'
  | 'priority'
  | 'claim'
  | 'checklist'
  | 'updated'

/**
 * How much of the table the list's width holds: every column; all but «Goal and
 * stage» and «Project»; all but the five that read as a line under the title; or the
 * reference and the title.
 */
export type Fit = 'full' | 'wide' | 'medium' | 'narrow'

export interface ListColumn {
  key: SortKey
  label: string
  numeric?: boolean
}

export const LIST_COLUMNS: readonly ListColumn[] = [
  // The reference starts after its glyph slots, so its heading starts where they do.
  { key: 'reference', label: 'workItem.list.reference' },
  { key: 'title', label: 'workItem.list.title' },
  { key: 'goal', label: 'workItem.list.goal' },
  { key: 'project', label: 'workItem.list.project' },
  { key: 'state', label: 'workItem.list.state' },
  { key: 'priority', label: 'workItem.list.priority' },
  { key: 'claim', label: 'workItem.list.claim' },
  { key: 'checklist', label: 'workItem.list.checklist', numeric: true },
  { key: 'updated', label: 'workItem.list.updated' },
]

/**
 * The columns each fit folds under the title. The steps and the date stay
 * columns longest, because they are compared down the list; the goal and stage, the
 * project, the state, the priority and the holder read as well as a line under the
 * title, the state still marked by its dot, and leave a long title its second line.
 * «Goal and stage» and «Project» give way first: beside every other column in a list
 * 900px wide, «Goal and stage» alone left the title 20 characters and pushed the
 * table past the list's edge.
 */
const FOLDED: Record<Fit, ReadonlySet<SortKey>> = {
  full: new Set(),
  wide: new Set(['goal', 'project']),
  medium: new Set(['goal', 'project', 'state', 'priority', 'claim']),
  narrow: new Set(['goal', 'project', 'state', 'priority', 'claim', 'checklist', 'updated']),
}

export function isFolded(fit: Fit, key: SortKey): boolean {
  return FOLDED[fit].has(key)
}

/** Whether a list of this fit prints an open blocker and the labels under a title, not a line of facts. */
export const labelsUnder = (fit: Fit): boolean => fit === 'full' || fit === 'wide'

/**
 * Whether the title's heading offers the folded columns' sorts as one choice rather than as a
 * run of buttons after its own: wherever the state, the priority and the holder fold, so the
 * head folds before it wraps. The run of «Goal and stage» and «Project» is short; that of the
 * five took a second line of a list 703px wide in English and a third of one 585px wide in
 * Russian once «Steps» became «Conditions».
 */
export const sortsChosen = (fit: Fit): boolean => fit === 'medium' || fit === 'narrow'

/**
 * The columns a list draws: «Goal and stage» where `goal`, since the tree by goal shows it
 * by a row's place, and «Project» where `project`, by the rule of a tile's project mark.
 */
export const drawnColumns = ({ goal, project }: { goal: boolean; project: boolean }) =>
  LIST_COLUMNS.filter(
    (column) => (column.key !== 'goal' || goal) && (column.key !== 'project' || project),
  )

/**
 * What a list stands, from every column to the fewest: each fit, and last the narrowest
 * again with the title's choice of order folded to its chevron, `bare`, its name in its hint.
 * A reference column a tree's lead and an urgent glyph widen left the title of a phone's list
 * 136px, and «Порядок» beside the title's sort needed 158.
 */
export type Level = Fit | 'bare'

/** The levels from the one that stands every column to the one that stands the fewest. */
export const LEVELS: readonly Level[] = ['full', 'wide', 'medium', 'narrow', 'bare']

/** The fit a level stands its columns in. */
export const fitOf = (level: Level): Fit => (level === 'bare' ? 'narrow' : level)

/**
 * The level for a list `room` pixels wide: the widest, from `from` on, whose table the room
 * holds. `needs` is how wide each level's table was drawn where the room did not hold it; a
 * level it does not name is tried, and the last stands whatever it needs.
 *
 * A level's need is its table's own (`useListFit.ts`): every column as wide as its widest
 * row and its heading, the title its 36 characters and its heading on one line, a tree's
 * first column its lead. Fixed widths chose it before, set where a typical title kept 36
 * characters beside a flat list's columns: longer states, holders and dates left the title
 * of a flat list 946px wide 172px and its heading on two lines.
 */
export function levelFor(
  room: number,
  needs: ReadonlyMap<Level, number>,
  from: Level = 'full',
): Level {
  const tried = LEVELS.slice(LEVELS.indexOf(from))
  return tried.find((level) => (needs.get(level) ?? 0) <= room) ?? 'bare'
}

const urgency = new Map(PRIORITIES.map((priority, index) => [priority, index + 1]))

/**
 * Past every name, so the work naming several projects sorts after each project's: a
 * collator puts a noncharacter after every letter, as code units do.
 */
const SEVERAL = String.fromCodePoint(0x10_ff_ff)

/**
 * The projects a row sorts by, by name: work naming none first, as an empty string
 * sorts, then each project's, then work naming several, whose cell says so.
 */
function projectsValue(item: WorkItemBrief, collator: Intl.Collator): string {
  const names = [
    ...new Set(item.projects.map((p) => (p.display_name ?? p.project_id).toLocaleLowerCase())),
  ].sort(collator.compare)
  return names.length > 1 ? `${SEVERAL}${names.join(' ')}` : (names[0] ?? '')
}

function stepsOf(item: WorkItemBrief): { done: number; total: number } {
  return {
    done: item.checklist.filter((step) => step.done).length,
    total: item.checklist.length,
  }
}

/** How a row's state reads, which is what the state column sorts by. */
type StateName = (item: StandingItem) => string

/** The work rows are named in, by id: where a row's goal and stage are found. */
type ById = ReadonlyMap<string, WorkItemBrief>

function sortValue(
  item: WorkItemBrief,
  key: SortKey,
  stateName: StateName,
  { byId, collator }: { byId: ById; collator: Intl.Collator },
): number | string {
  if (key === 'reference') return item.number
  if (key === 'title') return item.title.toLocaleLowerCase()
  // Work under no goal sorts before every goal's, as an empty string does.
  if (key === 'goal') return goalPath(item, byId).join(' › ').toLocaleLowerCase()
  if (key === 'project') return projectsValue(item, collator)
  if (key === 'state') return stateName(item).toLocaleLowerCase()
  if (key === 'priority') return urgency.get(item.priority) ?? 0
  if (key === 'claim') return holderRef(item).toLocaleLowerCase()
  if (key === 'checklist') {
    const { done, total } = stepsOf(item)
    return total ? done / total : -1
  }
  return item.updated_at
}

/**
 * The items ordered by `key`, ties broken by number so the order is stable; a row's
 * goal and stage are read from `space`, which holds them where a filter left them out.
 * Words a row shows are compared as the interface's language (`locale`) orders them;
 * the time of the last change, which the row shows otherwise written, by its code units.
 */
export function sortedRows(
  items: readonly WorkItemBrief[],
  { descending, key }: { descending: boolean; key: SortKey },
  stateName: StateName,
  { locale, space = items }: { locale: string; space?: readonly WorkItemBrief[] },
): WorkItemBrief[] {
  const direction = descending ? -1 : 1
  const collator = collatorOf(locale)
  const byId: ById =
    key === 'goal' ? new Map(space.map((item) => [item.work_item_id, item])) : new Map()
  const context = { byId, collator }
  const compare = (a: number | string, b: number | string): number => {
    if (a === b) return 0
    if (typeof a === 'number' && typeof b === 'number') return a - b
    if (key === 'updated') return a > b ? 1 : -1
    return collator.compare(String(a), String(b))
  }
  return [...items].sort((left, right) => {
    const a = sortValue(left, key, stateName, context)
    const b = sortValue(right, key, stateName, context)
    return compare(a, b) * direction || left.number - right.number
  })
}
