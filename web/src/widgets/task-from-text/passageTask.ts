/**
 * What a task made from a passage starts as: the space and the project of what it was found in,
 * a title from its first words, and the passage quoted over the link to it.
 *
 * A passage of a card belongs to the card's item. One of a plan belongs to the task its section
 * is worked in, the one a remark on it goes to first (`rankSectionTasks`). A section nobody
 * works on has no such task, so the new one is found in none: it stands in a space of the
 * document's project and names the section as its source, and from then on works on it. Only
 * then: with a source of its own a task found in another would take that one's section, and the
 * next passage of it would be found in the task just made.
 */
import { documentLinkIn } from '@/features/text-remark/documentLinkIn.ts'
import { readSectionTasks } from '@/features/text-remark/sectionTasks.ts'

import { fetchPlanning } from '@/shared/api/planningApi.ts'
import type { PlanningReadModel } from '@/shared/api/planningModel.ts'
import type { ShellSpace } from '@/shared/api/platformApiTypes.ts'
import { sameSpace } from '@/shared/api/platformPlanningRefs.ts'
import type { PlanningSpaceRef } from '@/shared/api/platformPlanningRefs.ts'
import { referenceSpaceKey } from '@/shared/lib/referenceLinks.ts'
import type { PassageOrigin, TaskPassage } from '@/shared/lib/taskFromText.ts'
import { passageTitle, quoted, TASK_QUOTED } from '@/shared/lib/textPlace.ts'

export interface PassageTask {
  description: string
  /** The item it was found in; empty for a passage no task works on. */
  found: string
  model: PlanningReadModel & { planning_space: NonNullable<PlanningReadModel['planning_space']> }
  project: string
  projects: { default: boolean; display_name: string; project_id: string }[]
  /** The section of the plan it works on from now on, as `path#kb:…`; empty for none. */
  source: string
  space: PlanningSpaceRef
  title: string
}

/** Where tasks can be made: the main store's spaces, the one on show first among equals. */
export interface TaskPlaces {
  current: PlanningSpaceRef | null
  primary: string
  spaces: readonly ShellSpace[]
}

type DocumentOrigin = Extract<PassageOrigin, { kind: 'document' }>
type NamedProject = { display_name: string | null; project_id: string }

function spaceOfProject(project: string, { current, primary, spaces }: TaskPlaces) {
  const own = spaces.filter(
    (space) =>
      space.data_scope_id === primary &&
      space.projects.some(({ project_id: id }) => id === project),
  )
  return own.find((space) => current && sameSpace(space, current)) ?? own.at(0) ?? null
}

/** Null where the document's project is in no space a task can be made in. */
async function documentPlace(origin: DocumentOrigin, places: TaskPlaces) {
  const { leading } = await readSectionTasks(origin.path, origin.plan, new AbortController().signal)
  const [first] = leading
  if (first)
    return {
      found: first.reference,
      space: {
        data_scope_id: places.primary,
        space_key: referenceSpaceKey(first.reference),
      },
    }
  const space = spaceOfProject(origin.project, places)
  return (
    space && {
      found: '',
      space: { data_scope_id: space.data_scope_id, space_key: space.space_key },
    }
  )
}

/** The projects of what the passage was found in: of a card's item, or of the plan's task. */
function projectsOf(
  origin: PassageOrigin,
  found: string,
  model: PlanningReadModel,
): readonly NamedProject[] {
  if (origin.kind === 'item') return origin.projects
  const own = { display_name: null, project_id: origin.project }
  const task = model.work_items.find(({ reference }) => reference === found)
  const named = task?.projects ?? []
  // Of a task's several projects the plan's own is the one its section speaks of.
  return !named.length || named.some(({ project_id: id }) => id === origin.project) ? [own] : named
}

const sectionOf = (origin: PassageOrigin) =>
  origin.kind === 'document' && origin.plan.length ? `${origin.path}#${origin.plan[0]}` : ''

export async function passageTask(
  { link, origin, text }: TaskPassage,
  places: TaskPlaces,
): Promise<PassageTask | null> {
  const place =
    origin.kind === 'item'
      ? { found: origin.reference, space: origin.space }
      : await documentPlace(origin, places)
  if (!place) return null
  const model = await fetchPlanning(place.space)
  const { planning_space: held } = model
  if (!held) return null
  const written =
    origin.kind === 'item'
      ? link
      : await documentLinkIn(held.planning_space_id, { ...origin, link })
  const [project] = projectsOf(origin, place.found, model)
  const projects: PassageTask['projects'] = [...(held.projects ?? [])]
  if (project && !projects.some(({ project_id: id }) => id === project.project_id))
    projects.push({
      default: false,
      display_name: project.display_name ?? project.project_id,
      project_id: project.project_id,
    })
  return {
    ...place,
    description: quoted(text, written, TASK_QUOTED),
    model: { ...model, planning_space: held },
    project: project?.project_id ?? '',
    projects,
    source: place.found || written !== link ? '' : sectionOf(origin),
    title: passageTitle(text),
  }
}
