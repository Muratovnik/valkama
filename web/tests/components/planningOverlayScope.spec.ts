/** What a card opened over a page takes from its space, and which space it filters and opens in. */
import { createI18n } from 'vue-i18n'

import { flushPromises, mount } from '@vue/test-utils'
import type { ComponentMountingOptions } from '@vue/test-utils'
import { beforeEach, expect, it, vi } from 'vitest'

import PlanningCardOverlay from '@/pages/planning/PlanningCardOverlay.vue'
import PlanningCardPanel from '@/pages/planning/PlanningCardPanel.vue'

import { fetchPlanning } from '@/shared/api/planningApi.ts'
import { validateReadModel } from '@/shared/api/planningModel.ts'
import type { PlatformContextReady } from '@/shared/api/platformApiTypes.ts'
import { planningWorkItemEntity } from '@/shared/api/platformPlanningRefs.ts'
import { fetchSpaceFrame, validateSpaceFrame } from '@/shared/api/spaceFrameApi.ts'
import { messages } from '@/shared/i18n/index.ts'

import {
  attachedSpaceRef,
  dataScopeId,
  planningReadModel,
  projectId,
  spaceRef,
  spaceScope,
  workItemRef,
} from '../browser/planningFixtures.ts'
import { spaceFrameOf } from '../support/spaceFrame.ts'

vi.mock('@/shared/api/planningApi.ts', async (load) => ({
  ...(await load<typeof import('@/shared/api/planningApi.ts')>()),
  fetchPlanning: vi.fn(),
}))
vi.mock('@/shared/api/spaceFrameApi.ts', async (load) => ({
  ...(await load<typeof import('@/shared/api/spaceFrameApi.ts')>()),
  fetchSpaceFrame: vi.fn(),
}))

const model = () => validateReadModel(structuredClone(planningReadModel))
const frame = () => validateSpaceFrame(spaceFrameOf(structuredClone(planningReadModel)))
type Board = NonNullable<InstanceType<typeof PlanningCardOverlay>['$props']['board']>
/** The board of the card's space as the page hands it over, with the space it has read. */
const boardWith = (read: Board['model']): Board => ({
  model: read,
  move: undefined,
  visit: {} as Board['visit'],
  inputs: {} as Board['inputs'],
  show: vi.fn(),
})

function context(): PlatformContextReady {
  return {
    primary: { data_scope_id: dataScopeId, is_writable: true },
    ui_prefs: null,
    spaces: [spaceRef, attachedSpaceRef].map((space) => ({
      ...space,
      name: 'Example',
      default_project: projectId,
      projects: [{ project_id: projectId, display_name: 'Example' }],
      other_space_projects: [],
    })),
  }
}

type Props = Partial<NonNullable<ComponentMountingOptions<typeof PlanningCardOverlay>['props']>>
function overlay(props: Props = {}) {
  const wrapper = mount(PlanningCardOverlay, {
    props: {
      context: context(),
      entity: planningWorkItemEntity(workItemRef),
      primaryWriteScopeId: dataScopeId,
      scope: spaceScope,
      ...props,
    },
    global: {
      plugins: [createI18n({ legacy: false, locale: 'en', messages })],
      stubs: { PlanningCardPanel: true },
    },
  })
  return { wrapper, card: () => wrapper.getComponent(PlanningCardPanel).props('card') }
}

beforeEach(() => {
  vi.mocked(fetchPlanning).mockReset().mockResolvedValue(model())
  vi.mocked(fetchSpaceFrame).mockReset().mockResolvedValue(frame())
})

it('opens a label filter in the overlay card’s space, even over a report in a different space', async () => {
  const { wrapper, card } = overlay({
    entity: planningWorkItemEntity({ ...workItemRef, space_ref: attachedSpaceRef }),
  })
  await flushPromises()
  card()?.onFilter?.({ facet: 'labels', value: 'platform' })
  expect(wrapper.emitted('go')).toEqual([
    [
      {
        module_id: 'planning',
        scope: { kind: 'space', space_ref: attachedSpaceRef },
        state: { labels: 'platform' },
      },
    ],
  ])
  expect(wrapper.emitted('entity')).toBeUndefined()
  wrapper.unmount()
})

it('offers the states of its space without reading the space’s items, beside no board', async () => {
  const { wrapper, card } = overlay()
  expect(card()).toMatchObject({ workflow: null, spaceReading: true })
  await flushPromises()
  expect(card()).toMatchObject({ workflow: planningReadModel.workflow, spaceReading: false })
  expect(fetchSpaceFrame).toHaveBeenCalledExactlyOnceWith(workItemRef.space_ref)
  expect(fetchPlanning).not.toHaveBeenCalled()
  wrapper.unmount()
})

it('takes them from the board once it has read the space, and asks for nothing where it had', async () => {
  const { wrapper, card } = overlay({ board: null })
  await flushPromises()
  // The board is still mounting: the card does not wait for it.
  expect(card()?.workflow).toEqual(planningReadModel.workflow)
  const renamed = model()
  if (renamed.workflow) renamed.workflow.name = 'As the board has it'
  await wrapper.setProps({ board: boardWith(renamed) })
  expect(card()?.workflow?.name).toBe('As the board has it')
  expect(fetchSpaceFrame).toHaveBeenCalledOnce()
  wrapper.unmount()

  const held = overlay({ board: boardWith(model()) })
  await flushPromises()
  expect(held.card()?.workflow).toEqual(planningReadModel.workflow)
  expect(fetchSpaceFrame).toHaveBeenCalledOnce()
  held.wrapper.unmount()
})

it('says a space that could not be read once: itself beside no board, else the board', async () => {
  vi.mocked(fetchSpaceFrame).mockRejectedValue(new Error('offline'))
  const alone = overlay()
  await flushPromises()
  expect(alone.wrapper.emitted('notice')).toHaveLength(1)
  expect(alone.card()).toMatchObject({ workflow: null, spaceReading: false })
  alone.wrapper.unmount()
  const beside = overlay({ board: boardWith(null) })
  await flushPromises()
  expect(fetchSpaceFrame).toHaveBeenCalledTimes(2)
  expect(beside.wrapper.emitted('notice')).toBeUndefined()
  beside.wrapper.unmount()
})
