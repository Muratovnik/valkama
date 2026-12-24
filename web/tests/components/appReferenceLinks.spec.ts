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

import { usePlanningReferenceLinks } from '@/pages/planning/composables/usePlanningReferenceLinks.ts'

import { workItemAddress } from '@/entities/work-item/utils/workItemAddress.ts'

import { searchGlobalPlanningWorkItems } from '@/shared/api/planningGlobalSearchApi.ts'
import type { GlobalPlanningSearch } from '@/shared/api/planningGlobalSearchApi.ts'
import { validateReadModel } from '@/shared/api/planningModel.ts'
import { fetchSessionNames } from '@/shared/api/sessionNamesApi.ts'
import { messages } from '@/shared/i18n/index.ts'
import RichText from '@/shared/ui/RichText.vue'

import { planningReadModel } from '../browser/planningFixtures.ts'
import { hintOf } from '../support/hint.ts'
import { namedSession } from '../support/sessionNames.ts'

vi.mock('@/shared/api/sessionNamesApi.ts', () => ({
  NAMED_AT_ONCE: 200,
  fetchSessionNames: vi.fn(),
}))
vi.mock('@/shared/api/planningGlobalSearchApi.ts', () => ({
  searchGlobalPlanningWorkItems: vi.fn(),
}))

const space = { data_scope_id: '123e4567-e89b-42d3-a456-426614174000', space_key: 'MAIN' }
const session = '0f8fad5b-d9cb-469f-a165-70867728950e'
const target = { space_ref: space, reference: 'MAIN-12', writable: true }

/** `board` is the space of the card the text stands on; `whole` is false where no board holds it. */
function mountShell(
  source: string,
  extra: (typeof space)[] = [],
  board?: typeof space,
  whole = true,
) {
  const current = ref(0)
  const openHere = vi.fn()
  const openTarget = vi.fn()
  const openSession = vi.fn()
  const say = vi.fn()
  const wrapper = mount(
    {
      components: {
        Content: {
          components: { RichText },
          props: { source: { type: String, required: true } },
          setup() {
            const model = whole ? validateReadModel(planningReadModel) : null
            if (board) usePlanningReferenceLinks(board, model, false, openHere)
          },
          template: '<RichText :source="source" />',
        },
      },
      props: { source: { type: String, required: true } },
      setup() {
        useAppReferenceLinks({
          source: () => current.value,
          primaryScope: () => space.data_scope_id,
          spaces: () =>
            [space, ...extra].map((currentSpace) => ({
              ...currentSpace,
              name: 'Example',
              default_project: 'example',
              projects: [{ project_id: 'example', display_name: 'Example' }],
              other_space_projects: [],
            })),
          openTarget,
          openSession,
          say,
        })
      },
      template: '<Content :source="source" />',
    },
    {
      props: { source },
      global: { plugins: [createI18n({ legacy: false, locale: 'en', messages })] },
    },
  )
  return { wrapper, openTarget, openSession, openHere, say, current }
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
    vi.mocked(fetchSessionNames).mockReset().mockResolvedValue([])
    vi.mocked(searchGlobalPlanningWorkItems).mockReset()
  })

  it('resolves explicit short addresses globally even inside a same-key attached board', async () => {
    const attached = { ...space, data_scope_id: '123e4567-e89b-42d3-a456-426614174005' }
    const { wrapper, openTarget } = mountShell(
      'MAIN-264 [primary](/open/MAIN-264) [missing here](/open/MAIN-12)',
      [attached],
      attached,
    )
    const links = wrapper.findAll('a')
    expect(links.map((link) => link.attributes('href'))).toEqual([
      workItemAddress('', 'MAIN-264', {
        space_ref: attached,
        reference: 'MAIN-264',
        writable: false,
      }),
      '/open/MAIN-264',
      '/open/MAIN-12',
    ])
    vi.mocked(searchGlobalPlanningWorkItems).mockResolvedValue(search([found('MAIN-264')]))
    await wrapper.get('a[href="/open/MAIN-264"]').trigger('click')
    await flushPromises()
    expect(openTarget).toHaveBeenCalledExactlyOnceWith({ ...target, reference: 'MAIN-264' })
  })

  it('links a number of the card’s own space where no board holds it, and opens it on that card', async () => {
    const attached = { ...space, data_scope_id: '123e4567-e89b-42d3-a456-426614174005' }
    const { wrapper, openTarget, openHere } = mountShell(
      'MAIN-12 and [primary](/open/MAIN-12) and SHA-256',
      [attached],
      attached,
      false,
    )
    const links = wrapper.findAll('a[href]')
    expect(links.map((link) => [link.text(), link.attributes('href')])).toEqual([
      [
        'MAIN-12',
        workItemAddress('', 'MAIN-12', { ...target, space_ref: attached, writable: false }),
      ],
      ['primary', '/open/MAIN-12'],
    ])
    await links[0].trigger('click')
    expect(openHere).toHaveBeenCalledExactlyOnceWith('MAIN-12')
    expect(openTarget).not.toHaveBeenCalled()
    expect(searchGlobalPlanningWorkItems).not.toHaveBeenCalled()
  })

  it('keeps the original code span when the addressed space is unknown', () => {
    const url = 'http://localhost:8642/open/OTHER-12'
    const { wrapper } = mountShell(`\`${url}\``)
    expect(wrapper.get('code').text()).toBe(url)
  })

  it('routes local task addresses through the same owner as numbers, including Markdown labels', async () => {
    const local = `${location.origin}/open/MAIN-12`
    const { wrapper, openTarget } = mountShell(
      `[**Review**](http://127.0.0.1:8642/open/MAIN-12) [relative](/open/main-12) ${local} [other](https://example.org/open/MAIN-12) [wrong](http://127.0.0.1.example.org:8642/open/MAIN-12)`,
    )
    vi.mocked(searchGlobalPlanningWorkItems).mockResolvedValue(search([found('MAIN-12')]))
    const links = wrapper.findAll('a[href]')
    expect(links.map((link) => link.text())).toEqual([
      'Review',
      'relative',
      local,
      'other',
      'wrong',
    ])
    expect(links[0].get('strong').text()).toBe('Review')
    for (const link of links.slice(0, 3)) {
      expect(link.attributes('href')).toBe('/open/MAIN-12')
      expect(link.attributes('target')).toBeUndefined()
      await link.trigger('click')
      await flushPromises()
    }
    expect(openTarget).toHaveBeenCalledTimes(3)
    expect(openTarget).toHaveBeenLastCalledWith(target)
    expect(links.slice(3).map((link) => link.attributes('target'))).toEqual(['_blank', '_blank'])
  })

  it('distinguishes written task paths from remote links and unsafe schemes', () => {
    const { wrapper } = mountShell(
      '/open/main-12 and `http://localhost:8642/open/MAIN-12` [bad](javascript:/open/MAIN-12) [other](http://127.0.0.1:8888/open/MAIN-12)',
    )
    expect(
      wrapper.findAll('a[href]').map((link) => [link.text(), link.attributes('href')]),
    ).toEqual([
      ['/open/main-12', '/open/MAIN-12'],
      ['http://localhost:8642/open/MAIN-12', '/open/MAIN-12'],
      ['other', 'http://127.0.0.1:8888/open/MAIN-12'],
    ])
  })

  it('keeps the store of a copied card address even when the primary has the same number', async () => {
    const attached = { ...space, data_scope_id: '123e4567-e89b-42d3-a456-426614174005' }
    const card = { ...target, writable: false, space_ref: attached }
    const path = workItemAddress('', card.reference, card)
    const { wrapper, openTarget } = mountShell(
      `[attached](${location.origin}${path}) [remote](https://example.org${path})`,
      [attached],
    )
    const [local, remote] = wrapper.findAll('a[href]')
    expect(local.attributes('href')).toBe(path)
    expect(local.attributes('target')).toBeUndefined()
    await local.trigger('click')
    expect(openTarget).toHaveBeenCalledExactlyOnceWith(card)
    expect(searchGlobalPlanningWorkItems).not.toHaveBeenCalled()
    expect(remote.attributes('target')).toBe('_blank')
  })

  it.each([
    { space_ref: { ...space, space_key: 'ELSE' }, reason: 'store_unreadable' },
    { space_ref: space, reason: 'space_missing' },
  ] as const)(
    'reports a missing task when $reason cannot hide it',
    async ({ space_ref, reason }) => {
      const { wrapper, say } = mountShell('MAIN-12')
      vi.mocked(searchGlobalPlanningWorkItems).mockResolvedValueOnce({
        ...search([]),
        coverage: [{ status: 'unavailable', space_ref, reason }],
      })
      await wrapper.get('a[href="/open/MAIN-12"]').trigger('click')
      await flushPromises()
      expect(say).toHaveBeenCalledExactlyOnceWith('Task MAIN-12 was not found.', 'refused')
    },
  )

  it('reports an incomplete or failed lookup separately from a missing task', async () => {
    const { wrapper, openTarget, say } = mountShell('MAIN-12')
    const incomplete: GlobalPlanningSearch = {
      ...search([]),
      coverage: [{ status: 'unavailable', space_ref: space, reason: 'store_unreadable' }],
    }
    vi.mocked(searchGlobalPlanningWorkItems)
      .mockResolvedValueOnce(incomplete)
      .mockRejectedValueOnce(new Error('untrusted failure'))
      .mockResolvedValueOnce({ ...incomplete, items: [found('MAIN-12')] })
    const link = wrapper.get('a[href="/open/MAIN-12"]')
    await link.trigger('click')
    await flushPromises()
    expect(say).toHaveBeenCalledExactlyOnceWith(
      'Some sources were unavailable. Try opening MAIN-12 again.',
      'refused',
    )
    await link.trigger('click')
    await flushPromises()
    expect(say).toHaveBeenLastCalledWith('Could not look up MAIN-12. Try again.', 'refused')
    expect(openTarget).not.toHaveBeenCalled()
    await link.trigger('click')
    await flushPromises()
    expect(openTarget).toHaveBeenCalledExactlyOnceWith(target)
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

  it('keeps a session id as text until the server knows it, then names it and opens it', async () => {
    vi.mocked(fetchSessionNames).mockResolvedValueOnce([namedSession(session, { title: 'Demo' })])
    const { wrapper, openSession } = mountShell(`ran in ${session}, or \`${session}\``)
    expect(wrapper.find('.rich-reference').exists()).toBe(false)
    await flushPromises()
    // Written as code, the id is what the text means.
    const [link, code] = wrapper.findAll('.rich-reference')
    expect([link.text(), code.text()]).toEqual(['Demo', session])
    expect(link.classes()).not.toContain('identifier')
    expect(code.classes()).toContain('identifier')
    // Opening a session is an action with no address of its own.
    expect(link.attributes('role')).toBe('button')
    await link.trigger('click')
    expect(openSession).toHaveBeenCalledExactlyOnceWith(session)
    expect(fetchSessionNames).toHaveBeenCalledExactlyOnceWith([session])
  })

  it('keeps an id the server does not know, or cannot be asked about, as text', async () => {
    const unknown = mountShell('ran in 2f8fad5b-d9cb-469f-a165-70867728950e')
    await flushPromises()
    expect(unknown.wrapper.find('.rich-reference').exists()).toBe(false)
    vi.mocked(fetchSessionNames).mockRejectedValueOnce(new Error('offline'))
    const failed = mountShell('ran in 1f8fad5b-d9cb-469f-a165-70867728950e')
    await flushPromises()
    expect(failed.wrapper.find('.rich-reference').exists()).toBe(false)
  })
})
