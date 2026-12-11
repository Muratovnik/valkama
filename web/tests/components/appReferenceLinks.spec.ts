/**
 * The shell's layer of reference links: another known space's items, and
 * sessions the server knows. Each links only once it resolves, and is text
 * otherwise.
 */
import { ref } from 'vue'
import { createI18n } from 'vue-i18n'

import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { useAppReferenceLinks } from '@/app/composables/useAppReferenceLinks.ts'

import { fetchSessionContext } from '@/shared/api/api.ts'
import { searchGlobalPlanningWorkItems } from '@/shared/api/planningGlobalSearchApi.ts'
import type { GlobalPlanningSearch } from '@/shared/api/planningGlobalSearchApi.ts'
import { messages } from '@/shared/i18n/index.ts'
import type { ResolvedRef } from '@/shared/types/reference.ts'
import RichText from '@/shared/ui/RichText.vue'

import { hintOf } from '../support/hint.ts'

vi.mock('@/shared/api/api.ts', () => ({ fetchSessionContext: vi.fn() }))
vi.mock('@/shared/api/planningGlobalSearchApi.ts', () => ({
  searchGlobalPlanningWorkItems: vi.fn(),
}))

const space = { data_scope_id: '123e4567-e89b-42d3-a456-426614174000', space_key: 'MAIN' }
const session = '0f8fad5b-d9cb-469f-a165-70867728950e'
const target = { space_ref: space, reference: 'MAIN-12', writable: true }

function mountShell(source: string) {
  const current = ref(0)
  const openTarget = vi.fn()
  const openSession = vi.fn()
  const say = vi.fn()
  const wrapper = mount(
    {
      components: { RichText },
      props: { source: { type: String, required: true } },
      setup() {
        useAppReferenceLinks({
          source: () => current.value,
          primaryScope: () => space.data_scope_id,
          spaces: () => [
            {
              ...space,
              name: 'Example',
              default_project: 'example',
              projects: [{ project_id: 'example', display_name: 'Example' }],
              other_space_projects: [],
            },
          ],
          openTarget,
          openSession,
          say,
        })
      },
      template: '<RichText :source="source" />',
    },
    {
      props: { source },
      global: { plugins: [createI18n({ legacy: false, locale: 'en', messages })] },
    },
  )
  return { wrapper, openTarget, openSession, say, current }
}

/** A search row for one reference, as the global search answers it. */
function found(reference: string): GlobalPlanningSearch['items'][number] {
  return {
    target: { ...target, reference },
    item: {
      work_item_id: '00000000-0000-4000-8000-000000000012',
      planning_space_id: '00000000-0000-4000-8000-000000000001',
      reference,
      title: 'Parser',
      state: { name: 'Dev' },
      open: true,
      container_state: null,
      claim_ref: '',
    },
  }
}

function search(items: GlobalPlanningSearch['items']): GlobalPlanningSearch {
  return {
    interface_version: 'valkama-planning-search',
    query: 'MAIN-12',
    limit: 50,
    has_more: false,
    items,
    coverage: [],
  }
}

describe('the shell layer of reference links', () => {
  beforeEach(() => {
    vi.mocked(fetchSessionContext).mockReset()
    vi.mocked(searchGlobalPlanningWorkItems).mockReset()
  })

  it('discards late links after a second press or a change of reader', async () => {
    const { wrapper, openTarget, say, current } = mountShell('MAIN-12 and MAIN-13')
    const links = wrapper.findAll('.rich-reference')
    const deliver: ((value: GlobalPlanningSearch) => void)[] = []
    vi.mocked(searchGlobalPlanningWorkItems).mockImplementation(
      () =>
        new Promise<GlobalPlanningSearch>((resolve) => {
          deliver.push(resolve)
        }),
    )
    await links[0].trigger('click')
    await links[1].trigger('click')
    deliver[1](search([found('MAIN-13')]))
    deliver[0](search([found('MAIN-12')]))
    await flushPromises()
    expect(openTarget).toHaveBeenCalledExactlyOnceWith({ ...target, reference: 'MAIN-13' })
    await links[0].trigger('click')
    current.value++
    deliver[2](search([found('MAIN-12')]))
    await flushPromises()
    expect(openTarget).toHaveBeenCalledTimes(1)
    expect(say).not.toHaveBeenCalled()
  })

  it('links an item of a known space and opens what the search finds for it exactly', async () => {
    vi.mocked(fetchSessionContext).mockResolvedValue({ resolved: false } as ResolvedRef)
    const { wrapper, openTarget, say } = mountShell('MAIN-12 and SHA-256 and OTHER-3')
    const buttons = wrapper.findAll('.rich-reference')
    expect(buttons.map((button) => button.text())).toEqual(['MAIN-12'])
    // A link to the item's short address, which the server leads to the same card.
    expect(buttons[0]?.element.tagName).toBe('A')
    expect(buttons[0]?.attributes('href')).toBe('/open/MAIN-12')
    // Its hover text is its card; its old words are what it says it does.
    expect(hintOf(buttons[0])).toBeUndefined()
    expect(buttons[0]?.attributes('aria-description')).toBe('Open task MAIN-12')
    vi.mocked(searchGlobalPlanningWorkItems).mockResolvedValueOnce(
      search([found('MAIN-120'), found('MAIN-12')]),
    )
    await buttons[0]?.trigger('click')
    await flushPromises()
    expect(searchGlobalPlanningWorkItems).toHaveBeenCalledWith('MAIN-12', expect.any(AbortSignal))
    expect(openTarget).toHaveBeenCalledExactlyOnceWith({ ...target, reference: 'MAIN-12' })
    expect(say).not.toHaveBeenCalled()
  })

  it('says a known-space reference was not found rather than opening a near match', async () => {
    const { wrapper, openTarget, say } = mountShell('MAIN-12')
    // Text that only mentions it, and a longer number, are not it.
    vi.mocked(searchGlobalPlanningWorkItems).mockResolvedValueOnce(search([found('MAIN-120')]))
    await wrapper.get('.rich-reference').trigger('click')
    await flushPromises()
    expect(openTarget).not.toHaveBeenCalled()
    expect(say).toHaveBeenCalledExactlyOnceWith('Task MAIN-12 was not found.', 'refused')
  })

  it('keeps a session id as text until the server knows it, then opens it', async () => {
    vi.mocked(fetchSessionContext).mockResolvedValueOnce({ resolved: true } as ResolvedRef)
    const { wrapper, openSession } = mountShell(`ran in ${session}`)
    expect(wrapper.find('.rich-reference').exists()).toBe(false)
    await flushPromises()
    const link = wrapper.get('.rich-reference')
    expect(link.text()).toBe(session)
    expect(link.classes()).toContain('identifier')
    // Opening a session is an action with no address of its own.
    expect(link.attributes('role')).toBe('button')
    await link.trigger('click')
    expect(openSession).toHaveBeenCalledExactlyOnceWith(session)
    expect(fetchSessionContext).toHaveBeenCalledTimes(1)
  })

  it('keeps an id the server does not know, or cannot be asked about, as text', async () => {
    vi.mocked(fetchSessionContext).mockResolvedValueOnce({ resolved: false } as ResolvedRef)
    const unknown = mountShell(`ran in ${session}`)
    await flushPromises()
    expect(unknown.wrapper.find('.rich-reference').exists()).toBe(false)
    vi.mocked(fetchSessionContext).mockRejectedValueOnce(new Error('offline'))
    const failed = mountShell('ran in 1f8fad5b-d9cb-469f-a165-70867728950e')
    await flushPromises()
    expect(failed.wrapper.find('.rich-reference').exists()).toBe(false)
  })
})
