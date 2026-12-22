import { defineComponent, ref } from 'vue'

import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { requestListView } from '@/features/input-requests/utils/requestListView.ts'

import { fetchInputRequests } from '@/shared/api/inputRequestApi.ts'
import { createAppI18n } from '@/shared/i18n/index.ts'
import { provideSpaceNames } from '@/shared/lib/spaceNames.ts'

import { requestEntry, requestList, unavailableSource } from '../support/inputRequests.ts'
import { RequestsHost } from '../support/requestsHost.ts'
import { residentView } from '../support/residentView.ts'

vi.mock('@/shared/api/inputRequestApi.ts', async (original) => ({
  ...(await original<typeof import('@/shared/api/inputRequestApi.ts')>()),
  fetchInputRequests: vi.fn(),
}))

const STORE = requestEntry().target.space_ref.data_scope_id

/** The list the app loads: the question's space and one unread space are both in it. */
const SPACES = [
  { data_scope_id: STORE, space_key: 'TASK', name: 'Requests space' },
  { data_scope_id: STORE, space_key: 'AWAY', name: 'Detached space' },
]

const wrappers: ReturnType<typeof mount>[] = []

/** Mounts the hub under a root that provides the space list, as the app does. */
function hub(locale: 'en' | 'ru') {
  const Root = defineComponent({
    components: { RequestsHost },
    setup() {
      provideSpaceNames(ref(SPACES))
    },
    template: '<RequestsHost :open="true" />',
  })
  const wrapper = mount(Root, {
    attachTo: document.body,
    global: {
      plugins: [createAppI18n(locale)],
      stubs: { teleport: true },
    },
  })
  wrappers.push(wrapper)
  return wrapper
}

residentView(requestListView)

beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(fetchInputRequests).mockResolvedValue({
    ...requestList([requestEntry()]),
    coverage: [
      unavailableSource('AWAY', 'store_not_attached'),
      unavailableSource('GONE', 'store_not_attached'),
    ],
  })
})

afterEach(() => {
  for (const wrapper of wrappers.splice(0)) wrapper.unmount()
})

// A question and an unread source are named by the space the app lists them under,
// as the finder names them. A space the list does not hold is named by its key.
describe('space names and unread sources over the questions', () => {
  it('names the space of a question and of an unread source by its name, in both languages', async () => {
    const en = hub('en')
    await flushPromises()
    expect(en.get('.request-context').text()).toBe('Requests space · TASK-7')
    const enNotes = en.findAll('[data-coverage-note="source"]').map((note) => note.text())
    expect(enNotes).toContain('Detached space: Store not attached')
    expect(enNotes).toContain('GONE: Store not attached')

    const ru = hub('ru')
    await flushPromises()
    expect(ru.get('.request-context').text()).toBe('Requests space · TASK-7')
    const ruNotes = ru.findAll('[data-coverage-note="source"]').map((note) => note.text())
    expect(ruNotes).toContain('Detached space: Хранилище не подключено')
    expect(ruNotes).toContain('GONE: Хранилище не подключено')
  })

  it('names why each skipped source was not read, as the task finder does', async () => {
    vi.mocked(fetchInputRequests).mockResolvedValue({
      ...requestList([]),
      coverage: [
        unavailableSource('DETACHED', 'store_not_attached'),
        unavailableSource('FAILING', 'requests_unavailable'),
        unavailableSource('STRANGE', 'a raw server sentence'),
      ],
    })
    const wrapper = hub('en')
    await flushPromises()
    const notes = wrapper.findAll('[data-coverage-note="source"]').map((note) => note.text())
    expect(notes).toEqual([
      'DETACHED: Store not attached',
      'FAILING: Questions could not be read',
      'STRANGE: Could not be read',
    ])
    expect(wrapper.text()).not.toContain('source unavailable')
    expect(wrapper.text()).not.toContain('a raw server sentence')
  })
})
