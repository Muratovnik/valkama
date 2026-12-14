/** The filter's label choices over the server's real category counts and goal tree. */
import { flushPromises } from '@vue/test-utils'
import { afterEach, expect, it, vi } from 'vitest'

import type { OptionRow } from '@/shared/ui/choiceControls.ts'
import FacetFilter from '@/shared/ui/FacetFilter.vue'
import type { FacetSource } from '@/shared/ui/facetMenu.ts'

import project from '../fixtures/server/volumes-project.json'
import space from '../fixtures/server/volumes-space.json'
import { volumesDouble } from '../support/volumesDouble.ts'
import { forgetShell, mountPage, PROJECT, SPACE } from './volumesPageHost.ts'

afterEach(() => {
  vi.unstubAllGlobals()
  forgetShell()
})

it.each([
  { where: 'the space', scope: SPACE, fixture: space, labels: ['nested', 'ui'] },
  { where: 'the project', scope: PROJECT, fixture: project, labels: ['ui'] },
])('offers labels of nested tasks counted in $where', async ({ scope, fixture, labels }) => {
  const double = volumesDouble(() => fixture)
  const page = mountPage(double, scope)
  await flushPromises()
  const field = page.getComponent(FacetFilter)
  const { source } = field.props() as { source: FacetSource<OptionRow> }
  expect(source.values('label').rows.map((entry) => entry.text)).toEqual(labels)
})
