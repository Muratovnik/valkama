/**
 * The questions window narrowed to one scope. The oracle is the window's contract in DESIGN.md
 * («Questions waiting for an answer» and «Volumes»): opened from a place narrowed to a space, or
 * to a project of it, the window lists the questions on what the space's board holds, narrowed
 * to the project when the place was and to the Volumes page's kind and label when it has them,
 * read narrowed by the server, and says so; a chip names the space, the project by the name the
 * context bar gives it, the kind and the label, and removing it brings every space's questions
 * back. The rail's count stays every space's.
 */
import { defineComponent, ref } from 'vue'

import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import InputRequestsHub from '@/features/input-requests/components/InputRequestsHub.vue'
import { requestIdentity } from '@/features/input-requests/utils/requestIdentity.ts'
import { requestListView } from '@/features/input-requests/utils/requestListView.ts'

import { fetchInputRequests } from '@/shared/api/inputRequestApi.ts'
import type { QuestionScope } from '@/shared/api/inputRequestApi.ts'
import type { InputRequestEntry } from '@/shared/api/inputRequestModel.ts'
import { createAppI18n } from '@/shared/i18n/index.ts'
import { provideSpaceNames } from '@/shared/lib/spaceNames.ts'
import type { ChoiceOption } from '@/shared/ui/choiceControls'
import ChoiceSelect from '@/shared/ui/ChoiceSelect.vue'

import { requestEntry, requestList } from '../support/inputRequests.ts'
import { present } from '../support/present.ts'
import { residentView } from '../support/residentView.ts'

vi.mock('@/shared/api/inputRequestApi.ts', async (original) => ({
  ...(await original<typeof import('@/shared/api/inputRequestApi.ts')>()),
  fetchInputRequests: vi.fn(),
}))

const HERE = requestEntry()
const STORE = HERE.target.space_ref.data_scope_id
const TASK: QuestionScope = {
  space: { data_scope_id: STORE, space_key: 'TASK' },
  project: null,
  kinds: [],
  labels: [],
}
const ALPHA: QuestionScope = { ...TASK, project: 'alpha' }
/** Under the Volumes page's kind and label, in the space and at the top. */
const BUGS: QuestionScope = { ...ALPHA, kinds: ['bug'], labels: ['ui'] }
const TOP_BUGS: QuestionScope = { space: null, project: null, kinds: ['bug'], labels: ['ui'] }

/** A question waiting on a card of another space. */
function elsewhere(): InputRequestEntry {
  const entry = requestEntry()
  return {
    target: {
      ...entry.target,
      space_ref: { data_scope_id: STORE, space_key: 'AWAY' },
      reference: 'AWAY-3',
    },
    request: {
      ...entry.request,
      request_id: '44444444-4444-4444-8444-444444444444',
      reference: 'AWAY-3',
      title: 'Pick a region',
    },
  }
}

/** The spaces as the shell lists them, the context bar's source of the projects' names. */
const SPACES = [
  {
    data_scope_id: STORE,
    space_key: 'TASK',
    name: 'Requests space',
    projects: [{ project_id: 'alpha', display_name: 'Alpha app' }],
    other_space_projects: [{ project_id: 'beta', display_name: 'Beta lib', space_key: 'AWAY' }],
  },
  { data_scope_id: STORE, space_key: 'AWAY', name: 'Far space' },
  { data_scope_id: STORE, space_key: 'EMPTY', name: 'Quiet space' },
]

const wrappers: ReturnType<typeof mount>[] = []

/** The window under a root that holds its scope, as the shell does, and clears it on `all`. */
function hub(locale: 'en' | 'ru', scope: QuestionScope | null) {
  const counts: unknown[] = []
  const Root = defineComponent({
    components: { InputRequestsHub },
    setup() {
      provideSpaceNames(ref(SPACES))
      return { scope: ref(scope), counted: (value: unknown) => counts.push(value) }
    },
    template:
      '<InputRequestsHub :open="true" :scope="scope" @all="scope = null" @narrow="scope = $event" @count="counted" />',
  })
  const wrapper = mount(Root, {
    attachTo: document.body,
    global: {
      plugins: [createAppI18n(locale)],
      stubs: { teleport: true },
    },
  })
  wrappers.push(wrapper)
  return { wrapper, counts }
}

/** The questions on show, by their titles. */
const TITLES = ['Confirm deployment', 'Pick a region']
const shown = () =>
  [...document.querySelectorAll('[data-request-waiting]')].map((card) =>
    TITLES.find((title) => card.textContent.includes(title)),
  )
const chip = () => document.querySelector<HTMLButtonElement>('[data-part="scope"]')

residentView(requestListView)

beforeEach(() => {
  vi.resetAllMocks()
  // The server's own narrowing: a scope's read brings what its board holds, here one card.
  vi.mocked(fetchInputRequests).mockImplementation(async (options = {}) =>
    requestList(options.scope ? [HERE] : [HERE, elsewhere()]),
  )
})

afterEach(() => {
  for (const wrapper of wrappers.splice(0)) wrapper.unmount()
})

describe('the questions window narrowed to a space', () => {
  it('switches between only this space, all spaces and its board with shared projects', async () => {
    const shared = elsewhere()
    const unrelated = elsewhere()
    unrelated.request.request_id = '99999999-9999-4999-8999-999999999999'
    const all = [HERE, shared, unrelated]
    vi.mocked(fetchInputRequests).mockImplementation(async ({ scope } = {}) => {
      if (!scope?.space) return requestList(all)
      if (scope.space.space_key === 'EMPTY') return requestList([])
      if (scope.space.space_key === 'AWAY') return requestList([shared, unrelated])
      return requestList(scope.ownQuestionsOnly ? [HERE] : [HERE, shared])
    })
    function expectEntries(entries: InputRequestEntry[]) {
      const rows = document.querySelectorAll<HTMLElement>('[data-request-waiting]')
      const shown = [...rows].map((row) => row.dataset.requestWaiting)
      expect(shown).toHaveLength(entries.length)
      expect(new Set(shown)).toEqual(new Set(entries.map((entry) => requestIdentity(entry))))
    }
    const { wrapper } = hub('en', null)
    await flushPromises()
    async function choose(label: string) {
      const chooser = wrapper.getComponent(ChoiceSelect)
      expect(chooser.get('[role="combobox"]').attributes('aria-label')).toBe(
        'Questions in all spaces',
      )
      const { options } = chooser.props() as { options: readonly ChoiceOption[] }
      const option = present(
        options.find((item) => item.label === label),
        label,
      )
      chooser.vm.$emit('update:modelValue', option.value)
      await flushPromises()
    }
    async function reset() {
      await present(
        wrapper.findAll('button').find((item) => item.text() === 'All spaces'),
        'reset',
      ).trigger('click')
      await flushPromises()
      expectEntries(all)
    }
    expectEntries(all)
    await choose('Questions in Requests space')
    expect(vi.mocked(fetchInputRequests).mock.calls.at(-1)?.[0]?.scope).toEqual({
      ...TASK,
      ownQuestionsOnly: true,
    })
    expectEntries([HERE])
    await reset()
    await choose('Questions in Far space')
    expectEntries([shared, unrelated])
    await reset()
    await choose('Questions in Quiet space')
    expectEntries([])
    await reset()
    await choose('On the board of Requests space')
    expectEntries([HERE, shared])
    expect(vi.mocked(fetchInputRequests).mock.calls.at(-1)?.[0]?.scope).toEqual(TASK)
    expect(chip()?.textContent.trim()).toBe('Requests space')
  })

  it.each([
    { scope: BUGS, title: 'Findings across Requests space', chipName: 'Requests space' },
    { scope: TOP_BUGS, title: 'Findings across all spaces', chipName: undefined },
  ])(
    'names only the space the whole stack belongs to — $title',
    async ({ scope, title, chipName }) => {
      const { wrapper } = hub('en', scope)
      await flushPromises()
      const select = (name: string) =>
        present(
          wrapper.findAll('[role="tab"]').find((tab) => tab.text() === name),
          name,
        ).trigger('click')
      await select('Findings')
      expect(chip()?.textContent.trim()).toBe(chipName)
      expect(wrapper.text()).toContain(title)
      expect(wrapper.text()).not.toContain('only on tasks of kind Bug')
      expect(wrapper.text()).toContain('Project, kind and label filters do not apply.')
      await select('Questions')
      expect(chip()?.textContent).toContain('Bug · ui')
    },
  )

  it('lists the space’s board’s questions, read narrowed, names the space and counts every space’s', async () => {
    const { counts } = hub('en', TASK)
    await flushPromises()
    const asked = vi
      .mocked(fetchInputRequests)
      .mock.calls.map(([options]) => options?.scope ?? null)
    expect(asked).toContainEqual(TASK)
    expect(asked).toContainEqual(null)
    expect(shown()).toEqual(['Confirm deployment'])
    expect(chip()?.textContent.trim()).toBe('Requests space')
    expect(chip()?.getAttribute('aria-label')).toBe(
      'Show every space’s questions, not only those of Requests space',
    )
    expect(document.body.textContent).toContain('On the board of Requests space')
    expect(counts.at(-1)).toEqual({ value: 2, incomplete: false })
  })

  it('reads a project’s questions narrowed to it and names the project beside the space', async () => {
    const { counts } = hub('en', ALPHA)
    await flushPromises()
    const asked = vi.mocked(fetchInputRequests).mock.calls.map(([options]) => options?.scope)
    expect(asked).toContainEqual(ALPHA)
    expect(shown()).toEqual(['Confirm deployment'])
    expect(chip()?.textContent.trim()).toBe('Requests space · Alpha app')
    expect(document.body.textContent).toContain('On the board of Requests space, project Alpha app')
    // The rail's count is every space's, whatever the window is narrowed to.
    expect(counts.at(-1)).toEqual({ value: 2, incomplete: false })
  })

  it('brings every space’s questions back when the chip is removed', async () => {
    hub('en', TASK)
    await flushPromises()
    expect(shown()).toHaveLength(1)
    chip()?.click()
    await flushPromises()
    expect(shown()).toHaveLength(2)
    expect(shown()).toContain('Pick a region')
    expect(chip()).toBeNull()
    expect(document.body.textContent).toContain('Questions in all spaces')
    expect(document.body.textContent).not.toContain('On the board of')
  })

  it('opened from no space lists every space’s questions with no chip', async () => {
    hub('en', null)
    await flushPromises()
    expect(shown()).toHaveLength(2)
    expect(chip()).toBeNull()
    const asked = vi.mocked(fetchInputRequests).mock.calls.map(([options]) => options?.scope)
    expect(asked.every((scope) => scope === undefined)).toBe(true)
  })

  it('says the narrowing in Russian', async () => {
    hub('ru', ALPHA)
    await flushPromises()
    expect(chip()?.textContent.trim()).toBe('Requests space · Alpha app')
    expect(chip()?.getAttribute('aria-label')).toBe(
      'Показать вопросы всех пространств, а не только Requests space · Alpha app',
    )
    expect(document.body.textContent).toContain(
      'На доске пространства Requests space, проект Alpha app',
    )
  })

  it('names another space’s project by its name, and one the bar does not offer by its id', async () => {
    hub('en', { ...TASK, project: 'beta' })
    await flushPromises()
    expect(chip()?.textContent.trim()).toBe('Requests space · Beta lib')
    for (const wrapper of wrappers.splice(0)) wrapper.unmount()
    hub('en', { ...TASK, project: 'unlisted' })
    await flushPromises()
    expect(chip()?.textContent.trim()).toBe('Requests space · unlisted')
  })
})

describe('the questions window under the Volumes page’s kind and label', () => {
  it('reads the page’s filter and says it in the chip and the subtitle', async () => {
    hub('en', BUGS)
    await flushPromises()
    const asked = vi.mocked(fetchInputRequests).mock.calls.map(([options]) => options?.scope)
    expect(asked).toContainEqual(BUGS)
    expect(chip()?.textContent.trim()).toBe('Requests space · Alpha app · Bug · ui')
    expect(document.body.textContent).toContain(
      'On the board of Requests space, project Alpha app, only on tasks of kind Bug with the' +
        ' label ui',
    )
  })

  it('says the filter in Russian', async () => {
    hub('ru', BUGS)
    await flushPromises()
    expect(chip()?.textContent.trim()).toBe('Requests space · Alpha app · Дефект · ui')
    expect(document.body.textContent).toContain(
      'На доске пространства Requests space, проект Alpha app, только на задачах вида «Дефект»' +
        ' с меткой «ui»',
    )
  })

  it('narrows every space’s questions at the top, and the chip brings them all back', async () => {
    const { counts } = hub('en', TOP_BUGS)
    await flushPromises()
    const asked = vi.mocked(fetchInputRequests).mock.calls.map(([options]) => options?.scope)
    expect(asked).toContainEqual(TOP_BUGS)
    expect(shown()).toEqual(['Confirm deployment'])
    expect(chip()?.textContent.trim()).toBe('Bug · ui')
    expect(chip()?.getAttribute('aria-label')).toBe(
      'Show every space’s questions, not only those on the chosen tasks',
    )
    expect(document.body.textContent).toContain('Only on tasks of kind Bug with the label ui')
    expect(counts.at(-1)).toEqual({ value: 2, incomplete: false })
    chip()?.click()
    await flushPromises()
    expect(shown()).toHaveLength(2)
    expect(chip()).toBeNull()
  })
})
