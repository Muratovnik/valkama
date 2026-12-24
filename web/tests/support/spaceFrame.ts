/** A space without its work, as the server cuts it from the space a read model holds. */
type Space = {
  interface_version: unknown
  planning_space: unknown
  work_items: readonly { labels: readonly string[] }[]
  workflow: unknown
}

export function spaceFrameOf<Model extends Space>(model: Model) {
  const interface_version: Model['interface_version'] = model.interface_version
  const planning_space: Model['planning_space'] = model.planning_space
  const workflow: Model['workflow'] = model.workflow
  const labels: Record<string, number> = {}
  for (const label of model.work_items.flatMap((item) => item.labels))
    labels[label] = (labels[label] ?? 0) + 1
  return { interface_version, planning_space, workflow, labels }
}
