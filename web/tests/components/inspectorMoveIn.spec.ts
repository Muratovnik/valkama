/**
 * «Move to a goal or stage» of a card's «…» opens its window, while moving out of the goal is
 * asked in the band under the bar: one place for each, and never the empty band of the other.
 */
import { flushPromises } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'

import InspectorMenu from '@/widgets/work-item-inspector/components/InspectorMenu.vue'

import type { WorkItem } from '@/shared/api/planningModel.ts'
import { planningSpaceRef } from '@/shared/api/platformPlanningRefs.ts'
import type { MenuEntry } from '@/shared/ui/menuEntries.ts'
import VMenu from '@/shared/ui/VMenu.vue'

import { inspectorResourceRef, workItemFixture } from '../fixtures/workItem.ts'
import { mountInspector, serveWrites, useInspectorHarness } from '../support/inspectorHarness.ts'

vi.mock('@/shared/api/executionApi.ts', async (load) => ({
  ...(await load<typeof import('@/shared/api/executionApi.ts')>()),
  fetchExecutionHistory: vi.fn(),
}))

vi.mock('@/shared/api/planningApi.ts', async (load) => ({
  ...(await load<typeof import('@/shared/api/planningApi.ts')>()),
  fetchPlanning: vi.fn(async () => ({ work_items: [] })),
  fetchWorkItem: vi.fn(),
}))

const PLACED: WorkItem = {
  ...workItemFixture('Placed work', 1),
  parent: 'QA-301',
  parent_id: '00000000-0000-4000-8000-000000000301',
}

async function open(item: WorkItem) {
  const space = planningSpaceRef(inspectorResourceRef)
  if (!space) throw new Error('the harness names no space')
  serveWrites({})
  const wrapper = mountInspector(item, {
    target: { reference: item.reference, space_ref: space, writable: true },
  })
  await flushPromises()
  return wrapper
}

/** Choose an entry of the card's «…» by its key, as a press on it does. */
async function choose(wrapper: VueWrapper, key: string) {
  const entries = wrapper
    .getComponent(InspectorMenu)
    .getComponent(VMenu)
    .props('entries') as MenuEntry[]
  const entry = entries.find((candidate) => candidate.key === key)
  if (entry?.kind !== 'action') throw new Error(`no action ${key} in the menu`)
  entry.select()
  await flushPromises()
}

const windowTitle = () => document.querySelector('[role="dialog"] h2')?.textContent?.trim()
const band = (wrapper: VueWrapper) => wrapper.find('[data-dividing]')

describe('moving a card under a goal from its «…»', () => {
  useInspectorHarness()

  it.each([
    ['open', PLACED],
    ['closed', { ...PLACED, open: false }],
  ])('opens its window for %s work, with no question in the band', async (_name, item) => {
    const wrapper = await open(item)
    expect(windowTitle()).toBeUndefined()
    await choose(wrapper, 'move-in')
    expect(windowTitle()).toBe('Move to goal or stage')
    expect(band(wrapper).exists()).toBe(false)
  })

  it('leaves moving out to the band, which it takes over from the window', async () => {
    const wrapper = await open(PLACED)
    await choose(wrapper, 'move-in')
    await choose(wrapper, 'move-out')
    expect(band(wrapper).attributes('data-dividing')).toBe('move-out')
    expect(windowTitle()).toBeUndefined()
  })
})
