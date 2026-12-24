import type { OpenContainer, WorkItemBrief } from '@/shared/api/planningModel.ts'

/** A space without its work, as the server cuts it from the space a read model holds. */
type Space = {
  interface_version: unknown
  planning_space: unknown
  work_items: readonly SpaceItem[]
  workflow: unknown
}

type SpaceItem = Pick<WorkItemBrief, 'other_space'> & {
  readonly [Fact in keyof OpenContainer]: unknown
} & { labels: readonly string[] }

const HOLDS_WORK: ReadonlySet<unknown> = new Set(['goal', 'stage'])

/** An open goal or stage by the facts its choice as a parent shows. */
const containerOf = (item: SpaceItem) => ({
  work_item_id: item.work_item_id,
  reference: item.reference,
  number: item.number,
  title: item.title,
  kind: item.kind,
  parent_id: item.parent_id,
  open: item.open,
  state: item.state,
  container_state: item.container_state,
})

export function spaceFrameOf<Model extends Space>(model: Model) {
  const interface_version: Model['interface_version'] = model.interface_version
  const planning_space: Model['planning_space'] = model.planning_space
  const workflow: Model['workflow'] = model.workflow
  const labels: Record<string, number> = {}
  for (const label of model.work_items.flatMap((item) => item.labels))
    labels[label] = (labels[label] ?? 0) + 1
  return { interface_version, planning_space, workflow, labels }
}

/** The open goals and stages of the space a read model holds, as their own read names them. */
export function openContainersOf<Model extends Space>(model: Model) {
  const interface_version: Model['interface_version'] = model.interface_version
  const containers = model.work_items
    .filter((item) => item.open === true && !item.other_space && HOLDS_WORK.has(item.kind))
    .map((item) => containerOf(item))
  return { interface_version, containers }
}
