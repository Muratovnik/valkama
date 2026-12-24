/**
 * The new-task dialog writes its description in the same markdown editor the
 * card does: `@` offers the tasks of the space the task is created in, the
 * preview is the text as the card will draw it, and Ctrl+Enter is the dialog's
 * own Create — held back, as the button is, until there is a title.
 */
import { createI18n } from 'vue-i18n'

import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import WorkItemComposer from '@/features/work-item-compose/WorkItemComposer.vue'

import { FACET_ORDER } from '@/entities/work-item/utils/facets.ts'

import { searchSpaceDocuments } from '@/shared/api/documentApi.ts'
import { createWorkItem } from '@/shared/api/planningApi.ts'
import { validateWorkItemRecord } from '@/shared/api/planningModel.ts'
import type { WorkItemBrief } from '@/shared/api/planningModel.ts'
import { searchPlanningWorkItems } from '@/shared/api/planningSearchApi.ts'
import { messages } from '@/shared/i18n/index.ts'

import { doneState, planningReadModel, workItem } from '../browser/planningFixtures.ts'
import { hintOf } from '../support/hint.ts'
import { present } from '../support/present.ts'

vi.mock('@/shared/api/planningApi.ts', () => ({ createWorkItem: vi.fn() }))
vi.mock('@/shared/api/planningSearchApi.ts', () => ({ searchPlanningWorkItems: vi.fn() }))
vi.mock('@/shared/api/documentApi.ts', () => ({ searchSpaceDocuments: vi.fn() }))
vi.mock('@/shared/api/sessionNamesApi.ts', () => ({ searchSessions: () => Promise.resolve([]) }))

const SPACE = '7a1c2f3e-4b5d-4e6f-8a9b-0c1d2e3f4a5b'

function mountComposer(locale = 'en', items: readonly WorkItemBrief[] = []) {
  return mount(WorkItemComposer, {
    attachTo: document.body,
    props: {
      open: true,
      space: SPACE,
      spaceKey: 'MAIN',
      workflow: planningReadModel.workflow,
      items,
    },
    global: {
      plugins: [createI18n({ legacy: false, locale, messages })],
      stubs: { OverlayHost: { template: '<div><slot /></div>' } },
    },
  })
}

async function typeDescription(wrapper: ReturnType<typeof mountComposer>, value: string) {
  const field = wrapper.get<HTMLTextAreaElement>('textarea')
  field.element.focus()
  await field.setValue(value)
  field.element.setSelectionRange(value.length, value.length)
  await field.trigger('input')
}

describe('WorkItemComposer description', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.mocked(createWorkItem).mockReset()
    vi.mocked(createWorkItem).mockResolvedValue(validateWorkItemRecord(workItem))
    vi.mocked(searchPlanningWorkItems).mockReset()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it.each(['en', 'ru'])('inserts one editable bug outline on demand in %s', async (locale) => {
    const wrapper = mountComposer(locale)
    const field = wrapper.get<HTMLTextAreaElement>('textarea')
    const label = locale === 'ru' ? '## Как воспроизвести' : '## Steps to reproduce'
    const insert = wrapper.get('.composer-example')
    await insert.trigger('click')
    expect(field.element.value).toContain(label)
    expect(document.activeElement).toBe(field.element)
    expect(wrapper.find('.composer-example').exists()).toBe(false)
    expect(createWorkItem).not.toHaveBeenCalled()
    await typeDescription(wrapper, 'My own version')
    await wrapper.get('input').setValue('A reproducible issue')
    await field.trigger('keydown', { key: 'Enter', ctrlKey: true })
    await flushPromises()
    expect(createWorkItem).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ description: 'My own version' }),
    )
    expect(Object.keys(vi.mocked(createWorkItem).mock.calls[0][0])).not.toContain('due_at')
    await wrapper.setProps({ open: false })
    await wrapper.setProps({ open: true })
    expect(wrapper.get<HTMLTextAreaElement>('textarea').element.value).toBe('')
    expect(wrapper.find('.composer-example').exists()).toBe(true)
    await typeDescription(wrapper, ' ')
    expect(wrapper.find('.composer-example').exists()).toBe(false)
    wrapper.unmount()
  })

  it('creates on Ctrl+Enter in the description, and only once there is a title', async () => {
    const wrapper = mountComposer()
    await typeDescription(wrapper, 'See **MAIN-12**')
    await wrapper.get('textarea').trigger('keydown', { key: 'Enter', ctrlKey: true })
    await flushPromises()
    expect(createWorkItem).not.toHaveBeenCalled()

    await wrapper.get('input').setValue('Ship the parser')
    await wrapper.get('textarea').trigger('keydown', { key: 'Enter', ctrlKey: true })
    await flushPromises()
    expect(createWorkItem).toHaveBeenCalledTimes(1)
    expect(createWorkItem).toHaveBeenCalledWith(
      expect.objectContaining({
        space: SPACE,
        title: 'Ship the parser',
        description: 'See **MAIN-12**',
      }),
    )
    expect(wrapper.emitted('created')).toEqual([['MAIN-264']])
  })

  it('offers the tasks and files of the space it creates in for @ and writes the chosen one', async () => {
    vi.mocked(searchPlanningWorkItems).mockResolvedValue([
      {
        work_item_id: '11111111-2222-4333-8444-555555555555',
        planning_space_id: SPACE,
        reference: 'MAIN-12',
        title: 'Parser',
        state: { name: 'Doing' },
        claim_ref: '',
      },
    ])
    vi.mocked(searchSpaceDocuments).mockResolvedValue([])
    const wrapper = mountComposer()
    await typeDescription(wrapper, 'After @pars')
    await vi.advanceTimersByTimeAsync(250)
    expect(searchPlanningWorkItems).toHaveBeenCalledWith('pars', SPACE, expect.any(AbortSignal))
    expect(searchSpaceDocuments).toHaveBeenCalledWith(SPACE, 'pars', expect.any(AbortSignal))
    expect(wrapper.get('[role="listbox"]').text()).toContain('Parser')
    await wrapper.get('textarea').trigger('keydown', { key: 'Enter' })
    await flushPromises()
    expect(wrapper.get<HTMLTextAreaElement>('textarea').element.value).toBe('After MAIN-12 ')
    expect(createWorkItem).not.toHaveBeenCalled()
  })

  it('previews the description as the card will draw it, in Russian too', async () => {
    const wrapper = mountComposer('ru')
    await typeDescription(wrapper, 'Нужно **срочно**')
    const preview = wrapper
      .findAll('button[role="tab"]')
      .find((option) => option.text() === 'Предпросмотр')
    expect(preview).toBeDefined()
    await preview?.trigger('click')
    expect(wrapper.get('textarea').element.closest('[inert]')).not.toBeNull()
    expect(wrapper.get('.markdown-preview strong').text()).toBe('срочно')
  })

  it.each([
    ['title', 198],
    ['description', 19_998],
  ] as const)(
    'creates with a %s of the allowed length whole, and holds a longer one',
    async (name, letters) => {
      const allowed = `🍵${'t'.repeat(letters)}Я`
      const wrapper = mountComposer()
      await wrapper.get('input').setValue('Ship the parser')
      const field = wrapper.get<HTMLInputElement>(name === 'title' ? 'input' : 'textarea')
      // The browser's own attribute would cut the text by units, unseen.
      expect(field.attributes('maxlength')).toBeUndefined()
      await field.setValue(`${allowed}!`)
      expect(field.element.value).toBe(`${allowed}!`)
      expect(field.attributes('aria-invalid')).toBe('true')
      expect(wrapper.text()).toContain(`Shorten the text to ${String(letters + 2)} characters.`)
      const create = wrapper.get<HTMLButtonElement>('button[type="submit"]')
      expect(create.element.disabled).toBe(true)
      await wrapper.get('textarea').trigger('keydown', { key: 'Enter', ctrlKey: true })
      await flushPromises()
      expect(createWorkItem).not.toHaveBeenCalled()
      await field.setValue(allowed)
      expect(create.element.disabled).toBe(false)
      await wrapper.get('textarea').trigger('keydown', { key: 'Enter', ctrlKey: true })
      await flushPromises()
      expect(createWorkItem).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ [name]: allowed }),
      )
    },
  )

  it('opens the unfinished description again in the write view', async () => {
    const wrapper = mountComposer()
    await typeDescription(wrapper, 'draft')
    const preview = wrapper
      .findAll('button[role="tab"]')
      .find((option) => option.text() === 'Preview')
    await preview?.trigger('click')
    await wrapper.setProps({ open: false })
    await wrapper.setProps({ open: true })
    expect(wrapper.get<HTMLTextAreaElement>('textarea').element.value).toBe('draft')
  })
})

describe('WorkItemComposer priority', () => {
  it('shows each level as one line, its mark and word, and names the chosen one on hover, in both languages', async () => {
    const cases = [
      {
        locale: 'en',
        label: 'Priority',
        options: ['Low', 'Medium', 'High', 'Urgent'],
      },
      {
        locale: 'ru',
        label: 'Приоритет',
        options: ['Низкий', 'Средний', 'Высокий', 'Срочный'],
      },
    ] as const
    for (const { locale, label, options } of cases) {
      const wrapper = mountComposer(locale)
      const trigger = wrapper.get(`.choice-trigger[aria-label="${label}"]`)
      // The chosen value starts at medium, the default the model gives; its hover is its level's name.
      expect(hintOf(trigger.get('.facet-mark')), locale).toBe(options[1])
      await trigger.trigger('keydown', { key: 'Enter' })
      await flushPromises()
      const rows = [...document.querySelectorAll<HTMLElement>('[role="option"]')]
      // Most pressing first, as the card and the filter offer them.
      expect(
        rows.map((row) => row.querySelector('.facet-word')?.textContent),
        locale,
      ).toEqual(options.toReversed())
      for (const name of options) {
        const option = present(
          rows.find((item) => item.textContent?.includes(name)),
          `${locale} option ${name}`,
        )
        // A level is one line: its word and no note under it, whatever class a note would take.
        expect(option.textContent?.trim(), `${locale} ${name}`).toBe(name)
      }
      wrapper.unmount()
    }
  })
})

const optionNames = () =>
  [...document.querySelectorAll('[role="option"]')].map((option) => option.textContent?.trim())

/** A brief of the space's work, as the board holds it. */
const brief = (number: number, fields: Partial<WorkItemBrief>): WorkItemBrief => ({
  ...workItem,
  comment_count: 0,
  work_item_id: `00000000-0000-4000-8000-${String(number).padStart(12, '0')}`,
  reference: `MAIN-${number}`,
  number,
  labels: [],
  projects: [],
  ...fields,
})

describe('WorkItemComposer goal and labels', () => {
  beforeEach(() => {
    vi.mocked(createWorkItem).mockReset()
    vi.mocked(createWorkItem).mockResolvedValue(validateWorkItemRecord(workItem))
  })
  // The lists are portalled to the body, so each field is unmounted before the body is cleared.
  const mounted: ReturnType<typeof mountComposer>[] = []
  const open = () => {
    const wrapper = mountComposer('en', items)
    mounted.push(wrapper)
    return wrapper
  }
  afterEach(() => {
    for (const wrapper of mounted.splice(0)) wrapper.unmount()
  })

  const items = [
    brief(3, { kind: 'goal', title: 'Old release', open: false, state: doneState }),
    brief(7, { kind: 'task', title: 'Holds two', labels: ['docs'] }),
    brief(12, { kind: 'goal', title: 'Parser', labels: ['platform'] }),
    // A stage inside a goal the board does not hold: it is offered all the same.
    brief(20, { kind: 'stage', title: 'Nested', parent_id: workItem.work_item_id }),
    brief(21, { kind: 'task', title: 'Plain', labels: ['platform', 'docs', 'platform-ui'] }),
    brief(22, { kind: 'bug', title: 'Another', labels: ['platform'] }),
  ]

  // A goal or a stage holds others, at any depth, so the field offers them and says so; a
  // task holds none, whatever was filed under it before.
  // (`workItemComposerParent.spec.ts` reads the tree they are laid out in.)
  it('offers only open parents and the labels of the space in their usual order', async () => {
    const wrapper = open()
    const [labels, goal] = wrapper.findAll('input[role="combobox"]')
    await goal?.trigger('keydown', { key: 'ArrowDown' })
    await flushPromises()
    expect(optionNames()).toEqual([
      'No goal',
      'MAIN-20 · NestedIn progress',
      'MAIN-12 · ParserIn progress',
    ])
    await goal?.trigger('keydown', { key: 'Escape' })
    await labels?.trigger('keydown', { key: 'ArrowDown' })
    await flushPromises()
    expect(optionNames()).toEqual(['platform', 'docs', 'platform-ui'])
  })

  it('sends the chosen goal by its reference and the labels as a list', async () => {
    const wrapper = open()
    await wrapper.get('input').setValue('Ship it')
    const [labels, goal] = wrapper.findAll<HTMLInputElement>('input[role="combobox"]')
    for (const [field, words] of [
      [goal, 'pars'],
      [labels, 'docs'],
      [labels, 'release'],
    ] as const) {
      field?.element.focus()
      await field?.setValue(words)
      await flushPromises()
      await field?.trigger('keydown', { key: 'Enter' })
      await flushPromises()
    }
    expect(wrapper.text()).toContain('docs')
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    expect(createWorkItem).toHaveBeenCalledWith(
      expect.objectContaining({ labels: ['docs', 'release'], parent: 'MAIN-12' }),
    )
  })

  it('sends a label typed and not chosen, as the press on Create leaves its field', async () => {
    const wrapper = open()
    await wrapper.get('input').setValue('Ship it')
    const [labels] = wrapper.findAll<HTMLInputElement>('input[role="combobox"]')
    labels?.element.focus()
    await labels?.setValue('release')
    labels?.element.blur()
    await flushPromises()
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    expect(vi.mocked(createWorkItem).mock.calls[0]?.[0].labels).toEqual(['release'])
  })

  it('sends no goal and no labels when none is chosen', async () => {
    const wrapper = open()
    await wrapper.get('input').setValue('Ship it')
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    const sent = vi.mocked(createWorkItem).mock.calls[0]?.[0]
    expect(sent?.labels).toEqual([])
    expect(sent).not.toHaveProperty('parent')
    expect(sent).not.toHaveProperty('checklist')
  })
})

describe('WorkItemComposer title', () => {
  beforeEach(() => {
    vi.mocked(createWorkItem).mockReset().mockResolvedValue(validateWorkItemRecord(workItem))
  })

  it('creates on Ctrl+Enter, as the description does', async () => {
    const wrapper = mountComposer()
    const title = wrapper.get('input')
    await title.setValue('Ship it')
    await title.trigger('keydown', { key: 'Enter', ctrlKey: true })
    await flushPromises()
    expect(createWorkItem).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ title: 'Ship it' }),
    )
  })
})

describe('WorkItemComposer conditions', () => {
  beforeEach(() => {
    vi.mocked(createWorkItem).mockReset().mockResolvedValue(validateWorkItemRecord(workItem))
  })

  it('writes a line a condition with the item, without the marks of a pasted list', async () => {
    const wrapper = mountComposer()
    await wrapper.get('input').setValue('Ship it')
    const field = wrapper.get('textarea[aria-label="Conditions"]')
    await field.setValue('- [ ] It opens\n\n- It closes\n')
    expect(wrapper.text()).toContain('Will add 2 conditions.')
    await field.trigger('keydown', { key: 'Enter', ctrlKey: true })
    await flushPromises()
    expect(createWorkItem).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ title: 'Ship it', checklist: ['It opens', 'It closes'] }),
    )
  })

  it('says a limit of the server before the send and keeps the text', async () => {
    const wrapper = mountComposer('ru')
    await wrapper.get('input').setValue('Выпуск')
    const field = wrapper.get<HTMLTextAreaElement>('textarea[aria-label="Условия"]')
    const text = `первая\n${'я'.repeat(1003)}`
    await field.setValue(text)
    expect(wrapper.text()).toContain('Строка 2 в условиях длиннее 1000 знаков: сократите на 3.')
    expect(field.attributes('aria-invalid')).toBe('true')
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    expect(createWorkItem).not.toHaveBeenCalled()
    expect(field.element.value).toBe(text)
    await field.setValue('первая')
    expect(field.attributes('aria-invalid')).toBeUndefined()
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    expect(createWorkItem).toHaveBeenCalledOnce()
  })
})

/**
 * The fields a person fills in, top to bottom, each by the name it is read by: its own label,
 * or the label that names it.
 */
const fieldNames = () =>
  [...document.querySelectorAll<HTMLElement>('input, textarea, button[role="combobox"]')].map(
    (control) =>
      control.getAttribute('aria-label') ??
      document.querySelector(`label[for="${control.id}"]`)?.textContent?.trim(),
  )

describe('WorkItemComposer field order', () => {
  it('asks for the facts in the card’s order and for the description and the conditions last', () => {
    const wrapper = mountComposer()
    // The decision: the title, the kind and the priority, the labels and the parent, then the
    // description; the dialog asked for the description between the two pairs.
    expect(fieldNames()).toEqual([
      'Title',
      'Kind',
      'Priority',
      'Labels',
      'Parent',
      'Description',
      'Conditions',
    ])
    // And that order is the registry's, in which every surface reads an item's facets.
    const facetField = { kind: 'Kind', priority: 'Priority', labels: 'Labels', parent: 'Parent' }
    const asked = FACET_ORDER.filter((facet) => facet in facetField).map(
      (facet) => facetField[facet as keyof typeof facetField],
    )
    expect(fieldNames().slice(1, -2)).toEqual(asked)
    wrapper.unmount()
  })
})
