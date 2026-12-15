import { createI18n } from 'vue-i18n'

import { flushPromises, mount } from '@vue/test-utils'
import { expect, it, vi } from 'vitest'

import PlanningCardOverlay from '@/pages/planning/PlanningCardOverlay.vue'
import PlanningCardPanel from '@/pages/planning/PlanningCardPanel.vue'

import { fetchPlanning } from '@/shared/api/planningApi.ts'
import { validateReadModel } from '@/shared/api/planningModel.ts'
import type { PlatformContextReady } from '@/shared/api/platformApiTypes.ts'
import { planningWorkItemEntity } from '@/shared/api/platformPlanningRefs.ts'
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

vi.mock('@/shared/api/planningApi.ts', async (load) => ({
  ...(await load<typeof import('@/shared/api/planningApi.ts')>()),
  fetchPlanning: vi.fn(),
}))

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

it('opens a label filter in the overlay card’s space, even over a report in a different space', async () => {
  vi.mocked(fetchPlanning).mockResolvedValue(validateReadModel(structuredClone(planningReadModel)))
  const wrapper = mount(PlanningCardOverlay, {
    props: {
      context: context(),
      entity: planningWorkItemEntity({ ...workItemRef, space_ref: attachedSpaceRef }),
      primaryWriteScopeId: dataScopeId,
      scope: spaceScope,
    },
    global: {
      plugins: [createI18n({ legacy: false, locale: 'en', messages })],
      stubs: { PlanningCardPanel: true },
    },
  })
  await flushPromises()
  wrapper.getComponent(PlanningCardPanel).props('card')?.onFilter?.({
    facet: 'labels',
    value: 'platform',
  })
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
