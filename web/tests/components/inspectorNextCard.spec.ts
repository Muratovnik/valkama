/**
 * Going from a card to the next one of the list it was opened from: the next is read ahead once
 * this one has stood a moment, and a card read before stands at once from its last answer while it
 * is read again, so no empty frame comes between the two (DESIGN.md, the card's head).
 */
import { flushPromises } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { fetchWorkItem } from '@/shared/api/planningApi.ts'
import type { WorkItem } from '@/shared/api/planningModel.ts'

import { deferred, workItemFixture } from '../fixtures/workItem.ts'
import { mountInspector, serveWrites, useInspectorHarness } from '../support/inspectorHarness.ts'

vi.mock('@/shared/api/executionApi.ts', async (load) => ({
  ...(await load<typeof import('@/shared/api/executionApi.ts')>()),
  fetchExecutionHistory: vi.fn(),
}))

vi.mock('@/shared/api/planningApi.ts', async (load) => ({
  ...(await load<typeof import('@/shared/api/planningApi.ts')>()),
  fetchWorkItem: vi.fn(),
}))

/** How long a card stands before the one after it is read. */
const STOOD_MS = 300

const card = (number: number, title: string): WorkItem => ({
  ...workItemFixture(title, 1),
  number,
  reference: `QA-${number}`,
  work_item_id: `00000000-0000-4000-8000-000000000${number}`,
})
const FIRST = card(320, 'The first of the list')
const SECOND = card(321, 'The second of the list')

const read = () => vi.mocked(fetchWorkItem).mock.calls.map(([reference]) => reference)
/** The card's title, which the harness's frame carries as the drawer is handed it. */
const headed = (wrapper: VueWrapper, title: string) => wrapper.find(`[title="${title}"]`).exists()

/** The first card of the list, with `next` after it, and what a read of the second answers. */
async function openFirst(next: string | null) {
  const wrapper = mountInspector(FIRST, {
    neighbours: { changed: false, next, position: 1, previous: null, total: 2 },
  })
  vi.mocked(fetchWorkItem).mockImplementation(async (reference) =>
    reference === SECOND.reference ? SECOND : FIRST,
  )
  await flushPromises()
  return wrapper
}

describe('the next card of a list', () => {
  useInspectorHarness()
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    serveWrites({})
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('is read once this one has stood a moment, and no sooner', async () => {
    const wrapper = await openFirst(SECOND.reference)
    expect(headed(wrapper, FIRST.title)).toBe(true)
    vi.advanceTimersByTime(STOOD_MS - 1)
    await flushPromises()
    expect(read()).toEqual([FIRST.reference])
    vi.advanceTimersByTime(1)
    await flushPromises()
    expect(read()).toEqual([FIRST.reference, SECOND.reference])
  })

  it('is not read for a reader who has already gone on', async () => {
    const wrapper = await openFirst(SECOND.reference)
    vi.advanceTimersByTime(STOOD_MS - 1)
    wrapper.unmount()
    vi.advanceTimersByTime(STOOD_MS)
    await flushPromises()
    expect(read()).toEqual([FIRST.reference])
  })

  it('stands at once from what was read ahead, and takes the newer answer when it comes', async () => {
    const wrapper = await openFirst(SECOND.reference)
    vi.advanceTimersByTime(STOOD_MS)
    await flushPromises()
    wrapper.unmount()

    const again = deferred<WorkItem>()
    const next = mountInspector(SECOND, { read: again.promise })
    expect(headed(next, SECOND.title)).toBe(true)
    again.resolve({ ...SECOND, title: 'Renamed meanwhile', revision: 2 })
    await flushPromises()
    expect(headed(next, 'Renamed meanwhile')).toBe(true)
    expect(headed(next, SECOND.title)).toBe(false)
  })

  it('waits as any first read does where nothing was read ahead', async () => {
    const wrapper = await openFirst(null)
    vi.advanceTimersByTime(STOOD_MS)
    await flushPromises()
    expect(read()).toEqual([FIRST.reference])
    wrapper.unmount()

    const late = deferred<WorkItem>()
    const next = mountInspector(SECOND, { read: late.promise })
    await flushPromises()
    expect(headed(next, SECOND.title)).toBe(false)
    late.resolve(SECOND)
    await flushPromises()
    expect(headed(next, SECOND.title)).toBe(true)
  })
})
