/**
 * Where a task made from a passage goes and what it is linked to: the item the passage is
 * from, the task that works on the plan's section, or, where nobody does, a space of the
 * document's project with no link at all.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { passageTask } from '@/widgets/task-from-text/passageTask.ts'

import { resolveDocuments } from '@/shared/api/documentApi.ts'
import { fetchPlanning } from '@/shared/api/planningApi.ts'
import { validateReadModel } from '@/shared/api/planningModel.ts'
import { openPlanningWorkItemsNaming } from '@/shared/api/planningSearchApi.ts'
import type { TaskPassage } from '@/shared/lib/taskFromText.ts'

import { planningReadModel, planningSpace } from '../browser/planningFixtures.ts'

vi.mock('@/shared/api/documentApi.ts', () => ({ resolveDocuments: vi.fn() }))
vi.mock('@/shared/api/planningApi.ts', () => ({ fetchPlanning: vi.fn() }))
vi.mock('@/shared/api/planningSearchApi.ts', () => ({ openPlanningWorkItemsNaming: vi.fn() }))

const PRIMARY = 'store-main'
const LINK = '[docs/plan.md · Step](docs/plan.md#kb:step:~:text=Ship%20it)'
const space = (space_key: string, project: string, data_scope_id = PRIMARY) => ({
  data_scope_id,
  default_project: project,
  name: space_key,
  other_space_projects: [],
  projects: [{ display_name: project, project_id: project }],
  space_key,
})
const PLACES = {
  current: { data_scope_id: PRIMARY, space_key: 'TWO' },
  primary: PRIMARY,
  spaces: [space('OLD', 'demo', 'store-attached'), space('ONE', 'demo'), space('TWO', 'demo')],
}
const plan: TaskPassage = {
  link: LINK,
  origin: {
    kind: 'document',
    path: 'docs/plan.md',
    plan: ['kb:step', 'kb:whole'],
    project: 'demo',
  },
  text: 'Ship it.',
}
const naming = (reference: string, source: string) => ({
  claim_ref: '',
  planning_space_id: planningSpace.planning_space_id,
  reference,
  source,
  state: { category: 'active', key: 'dev', name: 'Dev' },
  title: 'Work on the plan',
  work_item_id: planningReadModel.work_items[0].work_item_id,
})

describe('a task made from a passage', () => {
  beforeEach(() => {
    vi.mocked(fetchPlanning).mockResolvedValue(validateReadModel(planningReadModel))
    vi.mocked(openPlanningWorkItemsNaming).mockResolvedValue([])
    vi.mocked(resolveDocuments).mockResolvedValue([
      {
        markdown: true,
        path: 'docs/plan.md',
        project: 'demo',
        relative: 'docs/plan.md',
        status: 'file',
      },
    ])
  })

  it('stands in the space and the project of the card its passage is from', async () => {
    const at = { data_scope_id: PRIMARY, space_key: 'TWO' }
    const task = await passageTask(
      {
        link: '[Description of TWO-7](/open/TWO-7#description:~:text=Ship)',
        origin: {
          created: () => undefined,
          kind: 'item',
          projects: [{ display_name: 'Elsewhere', project_id: 'elsewhere' }],
          reference: 'TWO-7',
          space: at,
        },
        text: 'Ship it.',
      },
      PLACES,
    )
    expect(fetchPlanning).toHaveBeenLastCalledWith(at)
    expect(task).toMatchObject({
      found: 'TWO-7',
      project: 'elsewhere',
      source: '',
      title: 'Ship it',
    })
    expect(task?.projects.map(({ project_id: id }) => id)).toEqual(['example-project', 'elsewhere'])
  })

  it('is found in the task that works on the nearest section and not in one that names the plan', async () => {
    vi.mocked(openPlanningWorkItemsNaming).mockResolvedValue([
      naming('ONE-1', ''),
      naming('ONE-2', 'docs/plan.md#kb:whole'),
      naming('ONE-3', 'docs/plan.md#kb:step'),
    ])
    const task = await passageTask(plan, PLACES)
    expect(fetchPlanning).toHaveBeenLastCalledWith({ data_scope_id: PRIMARY, space_key: 'ONE' })
    expect(task).toMatchObject({ found: 'ONE-3', project: 'demo', source: '' })
  })

  it('stands with no link in the open space of the plan’s project where nobody works on it', async () => {
    const task = await passageTask(plan, PLACES)
    expect(fetchPlanning).toHaveBeenLastCalledWith({ data_scope_id: PRIMARY, space_key: 'TWO' })
    expect(task).toMatchObject({ found: '', project: 'demo', source: 'docs/plan.md#kb:step' })
    expect(task?.description).toBe(`> Ship it.\n>\n> ${LINK}\n\n`)
  })

  it('has nowhere to stand where only an attached store holds the plan’s project', async () => {
    const places = { ...PLACES, spaces: [space('OLD', 'demo', 'store-attached')] }
    expect(await passageTask(plan, places)).toBeNull()
  })

  it('names the file and no section where the path leads to another project there', async () => {
    vi.mocked(resolveDocuments).mockResolvedValue([{ path: 'docs/plan.md', status: 'missing' }])
    const task = await passageTask(plan, PLACES)
    expect(task?.source).toBe('')
    expect(task?.description).toContain('> demo: `docs/plan.md`')
  })
})
