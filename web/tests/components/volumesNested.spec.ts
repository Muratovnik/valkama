/** The filter's label choices over the server's real category counts and goal tree. */
import { flushPromises } from '@vue/test-utils'
import { afterEach, expect, it, vi } from 'vitest'

import { readView, writeView } from '@/pages/volumes/utils/volumesView.ts'

import type { OptionRow } from '@/shared/ui/choiceControls.ts'
import FacetFilter from '@/shared/ui/FacetFilter.vue'
import type { FacetSource } from '@/shared/ui/facetMenu.ts'

import project from '../fixtures/server/volumes-project.json'
import space from '../fixtures/server/volumes-space.json'
import { volumesAnswer, volumesDouble } from '../support/volumesDouble.ts'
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

it('keeps 64 Unicode characters in a report, a literal label and a list of labels', async () => {
  const label = `${'a'.repeat(63)}🍵`
  const report = volumesAnswer({ categories: { ready: 1 }, taskLabels: [label] })
  const double = volumesDouble(() => report)
  const page = mountPage(double, SPACE)
  await flushPromises()
  const field = page.getComponent(FacetFilter)
  const { source } = field.props() as { source: FacetSource<OptionRow> }
  expect(source.values('label').rows.map((entry) => entry.text)).toEqual([label])
  for (const labels of [[label], ['ui', label]]) {
    const view = { ...readView(undefined), labels }
    expect(readView(writeView(view)).labels).toEqual(labels)
  }
  expect(readView({ label: `${label}b` }).labels).toEqual([])
})
