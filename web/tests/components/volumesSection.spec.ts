/** Which section the Volumes page opens on. The oracle is DESIGN.md («Volumes»). */
import { flushPromises } from '@vue/test-utils'
import { afterEach, expect, it, vi } from 'vitest'

import { goalRow, volumesAnswer, volumesDouble } from '../support/volumesDouble.ts'
import { forgetShell, mountPage, SPACE } from './volumesPageHost.ts'

afterEach(() => {
  vi.unstubAllGlobals()
  forgetShell()
})

it.each([
  ['no section', {}, 'Goals'],
  ['one of its sections', { section: 'flow' }, 'Flow'],
  ['every section', { section: 'all' }, 'All sections'],
  ['a section it has not', { section: 'none-such' }, 'Goals'],
])('opens an address naming %s', async (_, state, shown) => {
  const goals = [goalRow({ reference: 'MAIN-10', total: 1 })]
  const page = mountPage(
    volumesDouble(() => volumesAnswer({ goals })),
    SPACE,
    { state },
  )
  await flushPromises()
  const chosen = page.get('[aria-label="Show sections"] [aria-checked="true"]')
  expect(chosen.text()).toBe(shown)
})
