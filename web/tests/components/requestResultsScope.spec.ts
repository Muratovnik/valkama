/** Results and changes can only be read from the primary store, even for colliding space keys. */
import { flushPromises, mount } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import AppRequestsHub from '@/app/components/AppRequestsHub.vue'

import { requestListView } from '@/features/input-requests/utils/requestListView.ts'

import { fetchInputRequests } from '@/shared/api/inputRequestApi.ts'
import type { QuestionScope } from '@/shared/api/inputRequestApi.ts'
import { fetchTurnResults } from '@/shared/api/turnResultApi.ts'
import { createAppI18n } from '@/shared/i18n/index.ts'

import { requestEntry, requestList } from '../support/inputRequests.ts'
import { present } from '../support/present.ts'
import { residentView } from '../support/residentView.ts'

vi.mock('@/shared/api/inputRequestApi.ts', async (original) => ({
  ...(await original<typeof import('@/shared/api/inputRequestApi.ts')>()),
  fetchInputRequests: vi.fn(),
}))
vi.mock('@/shared/api/turnResultApi.ts', async (original) => ({
  ...(await original<typeof import('@/shared/api/turnResultApi.ts')>()),
  fetchTurnResults: vi.fn(),
}))

const space = requestEntry().target.space_ref
const filters: QuestionScope = { space, project: 'alpha', kinds: ['bug'], labels: ['ui'] }
const wrappers: VueWrapper[] = []
residentView(requestListView)
beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(fetchInputRequests).mockResolvedValue(requestList([]))
  vi.mocked(fetchTurnResults).mockResolvedValue({ items: [], has_more: false })
})
afterEach(() => {
  for (const wrapper of wrappers.splice(0)) wrapper.unmount()
})

async function open(primaryScopeId: string) {
  const wrapper = mount(AppRequestsHub, {
    props: { open: true, scope: filters, primaryScopeId },
    attachTo: document.body,
    global: { plugins: [createAppI18n('en')], stubs: { teleport: true } },
  })
  wrappers.push(wrapper)
  await flushPromises()
  await present(
    wrapper.findAll('[role="tab"]').find((tab) => tab.text().startsWith('Results')),
    'Results',
  ).trigger('click')
  return wrapper
}

describe('inbox results scope', () => {
  it('keeps the task filters and identifies the primary source', async () => {
    const wrapper = await open(space.data_scope_id)
    expect(vi.mocked(fetchTurnResults).mock.calls[0]?.[0]).toEqual(filters)
    expect(wrapper.text()).toContain('Results from the primary store.')
    expect(wrapper.get('[data-part="scope"]').text()).toContain('TASK · alpha · Bug · ui')
    expect(wrapper.get('[data-part="scope"]').attributes('aria-label')).toBe(
      'Show all results from the primary store',
    )
  })

  it('does not represent an attached source as an empty primary result', async () => {
    const wrapper = await open('22222222-2222-4222-8222-222222222222')
    expect(fetchTurnResults).not.toHaveBeenCalled()
    expect(wrapper.text()).toContain('Results are only available for the primary store.')
    expect(wrapper.text()).not.toContain('No unopened turn results.')
    const chip = wrapper.get('[data-part="scope"]')
    expect(chip.text()).toBe('TASK')
    await chip.trigger('click')
    expect(wrapper.emitted('all')).toHaveLength(1)
    await wrapper.setProps({ scope: null })
    await flushPromises()
    expect(vi.mocked(fetchTurnResults).mock.calls[0]?.[0]).toBeNull()
    expect(wrapper.text()).toContain('No unopened turn results.')
  })
})
