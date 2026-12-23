/**
 * Choosing a section of the Volumes page against a double of the server's read (`volumesDouble`).
 * The oracle is DESIGN.md («Volumes»): a section chosen comes into view, once, when it is chosen.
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

it('brings into view the last of two sections chosen at once, and the first only when chosen again', async () => {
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
