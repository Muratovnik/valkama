/**
 * Choosing a section of the Volumes page against a double of the server's read (`volumesDouble`).
 * The oracle is DESIGN.md («Volumes»): a section chosen at the foot of the window comes into view,
 * once, when it is chosen;
 * the labels outside goals begin with the largest, and the rest come on request under the focus.
 */
import { flushPromises } from '@vue/test-utils'
import { afterEach, expect, it, vi } from 'vitest'

import { goalRow, volumesAnswer, volumesDouble } from '../support/volumesDouble.ts'
import { forgetShell, mountPage } from './volumesPageHost.ts'

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  forgetShell()
})

it('brings up from the foot of the window the last of two sections chosen at once, and the first only when chosen again', async () => {
  // The choice stands at the window's top edge here, and the window is a phone's strip high.
  vi.stubGlobal('innerHeight', 200)
  const reveal = vi.spyOn(Element.prototype, 'scrollIntoView')
  const page = mountPage(
    volumesDouble(() => volumesAnswer({ goals: [goalRow({ reference: 'MAIN-10' })] })),
  )
  await flushPromises()
  const options = page.get('[aria-label="Show sections"]').findAll('[role="radio"]')
  const choose = (name: string) => options.find((one) => one.text() === name)?.trigger('click')

  await Promise.all([choose('Flow'), choose('All sections')])
  await flushPromises()
  expect(reveal).toHaveBeenCalledTimes(1)

  await choose('Flow')
  await flushPromises()
  expect(reveal).toHaveBeenCalledTimes(2)
})

it('begins the labels outside goals with the twenty largest and goes on to the rest', async () => {
  const page = mountPage(
    volumesDouble(() =>
      volumesAnswer({
        categories: { ready: 30 },
        outside: {
          byProject: [{ project: 'alpha', tasks: 30 }],
          byLabel: Array.from({ length: 23 }, (_, at) => ({
            label: `label-${at}`,
            tasks: 30 - at,
          })),
        },
      }),
    ),
  )
  await flushPromises()
  const labels = page.get('[data-table="label"]')
  expect(labels.findAll('[data-row]')).toHaveLength(20)
  const more = labels.findAll('button').find((one) => one.text() === 'Show all 23')
  await more?.trigger('click')
  await flushPromises()
  expect(labels.findAll('[data-row]')).toHaveLength(23)
  expect(document.activeElement).toBe(labels.get('[data-row="label-20"]').element)
  expect(labels.text()).not.toContain('Show all')
  // The projects, each task in one row, stand whole.
  expect(page.get('[data-table="project"]').text()).not.toContain('Show all')
})
