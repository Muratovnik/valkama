/**
 * The filter field: three ways in — a preset, the menu and a mark clicked on a
 * view — that must make the same filter, and the keyboard of the Work bar.
 */
import { createI18n } from 'vue-i18n'

import { flushPromises, mount } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'

import { EMPTY_WORK_FILTER, toggleToken } from '@/entities/work-item/utils/workFilter.ts'
import type { WorkFilter } from '@/entities/work-item/utils/workFilter.ts'

import { messages, pluralRules } from '@/shared/i18n/index.ts'

import { boardItem } from '../fixtures/board.ts'
import WorkFilterField from '../support/workFilterField.ts'

const items = [
  boardItem(1, 'backlog', { labels: ['ui', 'agent'], claim_ref: 'claude (session 1baa03d7)' }),
  boardItem(2, 'todo', { labels: ['ui'] }),
]

function field(filter: WorkFilter = EMPTY_WORK_FILTER, locale = 'en') {
  const wrapper = mount(WorkFilterField, {
    attachTo: document.body,
    props: {
      'categories': ['triage', 'ready', 'review', 'blocked'] as const,
      items,
      filter,
      'onUpdate:filter': (next: WorkFilter) => wrapper.setProps({ filter: next }),
    },
    global: { plugins: [createI18n({ legacy: false, locale, messages, pluralRules })] },
  })
  return wrapper
}

const input = (wrapper: ReturnType<typeof field>) => wrapper.get('input[role="combobox"]')
const lastFilter = (wrapper: ReturnType<typeof field>) =>
  wrapper.emitted<[WorkFilter]>('update:filter')?.at(-1)?.[0]
const options = (wrapper: ReturnType<typeof field>) =>
  wrapper.findAll('[role="option"]').map((option) => option.text())
const option = (wrapper: ReturnType<typeof field>, name: string) => {
  const found = wrapper.findAll('[role="option"]').find((candidate) => candidate.text() === name)
  if (!found) throw new Error(`no option ${name}: ${options(wrapper).join(', ')}`)
  return found
}
const highlighted = (wrapper: ReturnType<typeof field>) =>
  wrapper.find('[role="option"][data-highlighted]').text()
const groupNames = (wrapper: ReturnType<typeof field>) =>
  wrapper.findAll('[role="listbox"] [role="group"] .option-group-name').map((name) => name.text())
const everywhere = (text: string) => `Search for “${text}” in all projects`
// Work that names no project offers «No project», so the project's facet is there too.
const CONDITIONS = [
  'Workable',
  'Has an assignee',
  'Waiting for my answer',
  'Awaiting triage',
  'Has an outcome',
  'From another space',
  'Closed in a period',
]
const FACETS = ['State', 'Kind', 'Priority', 'Assignee', 'Project', 'Label']

/** A `/` pressed with focus on the target, heard by the window as a real key is. */
const press = (target: EventTarget) =>
  target.dispatchEvent(new KeyboardEvent('keydown', { key: '/', bubbles: true }))

describe('the Work filter field', () => {
  it('makes the same filter from the menu and a mark on a view, with no presets beside it', async () => {
    const menu = field()
    // The conditions are the menu's, not buttons beside the field.
    expect(menu.findAll('button').map((button) => button.text())).toEqual([])
    await input(menu).trigger('click')
    await option(menu, 'Workable').trigger('click')
    const fromMenu = lastFilter(menu)

    // What the workspace does with a `filter` event from a tile or a row.
    const fromMark = toggleToken(EMPTY_WORK_FILTER, { facet: 'ready' })
    expect(fromMenu).toEqual(fromMark)

    const held = field()
    await input(held).trigger('click')
    await option(held, 'Has an assignee').trigger('click')
    expect(lastFilter(held)).toEqual(toggleToken(EMPTY_WORK_FILTER, { facet: 'held' }))

    const label = field()
    await input(label).trigger('click')
    await option(label, 'Label').trigger('click')
    await option(label, 'ui').trigger('click')
    expect(lastFilter(label)).toEqual(
      toggleToken(EMPTY_WORK_FILTER, { facet: 'labels', value: 'ui' }),
    )
  })

  it('opens on the facets under the conditions, and a facet’s row steps into its values', async () => {
    const wrapper = field()
    await input(wrapper).trigger('click')
    expect(input(wrapper).attributes('aria-expanded')).toBe('true')
    expect(groupNames(wrapper)).toEqual(['Filters', 'Filter by'])
    expect(options(wrapper)).toEqual([...CONDITIONS, ...FACETS])
    // A facet's row leads somewhere and is no value, so it is not «not selected» either.
    for (const name of FACETS)
      expect(option(wrapper, name).attributes('aria-selected')).toBeUndefined()

    await option(wrapper, 'Assignee').trigger('click')
    // Holders by the client that holds the work; the group's name is the way back.
    expect(options(wrapper)).toEqual(['Assignee', 'Claude Code'])
    expect(option(wrapper, 'Assignee').attributes('aria-label')).toBe(
      'Assignee: back to the facets',
    )
    await option(wrapper, 'Assignee').trigger('click')
    expect(options(wrapper)).toEqual([...CONDITIONS, ...FACETS])

    // Labels by how many items carry them; none is chosen until one is taken.
    await option(wrapper, 'Label').trigger('click')
    expect(options(wrapper)).toEqual(['Label', 'ui', 'agent'])
    const chosen = (names: string[]) =>
      names.map((name) => option(wrapper, name).attributes('aria-selected'))
    expect(chosen(['ui', 'agent'])).toEqual(['false', 'false'])
  })

  it('asks how labels combine only from the second one chosen', async () => {
    const wrapper = field({ text: '', labels: ['ui'], not: { labels: ['old'] } })
    await input(wrapper).trigger('click')
    await option(wrapper, 'Label').trigger('click')
    // A label shut out combines with nothing.
    expect(options(wrapper)).not.toContain('all')
    await wrapper.setProps({ filter: { text: '', labels: ['ui', 'agent'] } })
    const combining = ['all', 'any'].map((name) => option(wrapper, name))
    expect(combining.map((one) => one.attributes('aria-selected'))).toEqual(['true', 'false'])
    await combining[1]?.trigger('click')
    expect(lastFilter(wrapper)).toEqual({ text: '', labels: ['ui', 'agent'], labelsMatch: 'any' })
  })

  it('finds a value of any facet from the facets, and Enter takes it into its own facet', async () => {
    const wrapper = field()
    await input(wrapper).setValue('prio')
    await input(wrapper).trigger('keydown', { key: 'ArrowDown' })
    // A facet's name offers its every value; the text's own search ends the list.
    expect(options(wrapper)).toEqual(['Urgent', 'High', 'Medium', 'Low', everywhere('prio')])
    await input(wrapper).setValue('hig')
    expect(options(wrapper)).toEqual(['High', everywhere('hig')])
    expect(input(wrapper).attributes('aria-activedescendant')).toBe(
      wrapper.get('[role="option"]').attributes('id'),
    )
    await input(wrapper).trigger('keydown', { key: 'Enter' })
    // The text found the value; it was not a search of the work.
    expect(lastFilter(wrapper)).toEqual({ text: '', priority: ['high'] })
    await flushPromises()
    // The pick stands highlighted among the other priorities.
    expect(options(wrapper)).toEqual(['Priority', 'Urgent', 'High', 'Medium', 'Low'])
    expect(highlighted(wrapper)).toBe('High')
    expect(option(wrapper, 'High').attributes('aria-selected')).toBe('true')
  })

  it('narrows a facet’s values to the text, and the facets’ names are not searched there', async () => {
    const wrapper = field()
    await input(wrapper).trigger('click')
    await option(wrapper, 'Label').trigger('click')
    await input(wrapper).setValue('agen')
    expect(options(wrapper)).toEqual(['Label', 'agent', everywhere('agen')])
    await input(wrapper).setValue('label')
    expect(options(wrapper)).toEqual(['Label', everywhere('label')])
  })

  it('leaves the labels’ choice out of a list narrowed to some of them', async () => {
    const wrapper = field({ text: '', labels: ['ui', 'agent'] })
    await input(wrapper).setValue('agen')
    expect(options(wrapper)).toEqual(['agent', everywhere('agen')])
    // The facet's own name offers all of it, and the choice is part of that.
    await input(wrapper).setValue('label')
    expect(options(wrapper)).toEqual(['all', 'any', 'ui', 'agent', everywhere('label')])
  })

  it('walks the steps by keyboard: Enter in, ← or Backspace out', async () => {
    const wrapper = field({ text: '', kind: ['bug'] })
    const element = input(wrapper).element as HTMLInputElement
    element.focus()
    await input(wrapper).trigger('keydown', { key: 'ArrowDown' })
    expect(highlighted(wrapper)).toBe('Workable')
    // Past the other six conditions and «State».
    for (let step = 0; step < 8; step += 1)
      await input(wrapper).trigger('keydown', { key: 'ArrowDown' })
    expect(highlighted(wrapper)).toBe('Kind')
    await input(wrapper).trigger('keydown', { key: 'Enter' })
    await flushPromises()
    // In on the first value, which the field names to assistive technology.
    expect(options(wrapper)[0]).toBe('Kind')
    expect(highlighted(wrapper)).toBe(options(wrapper)[1])
    expect(input(wrapper).attributes('aria-activedescendant')).toBe(
      wrapper.get('[role="option"][data-highlighted]').attributes('id'),
    )

    await input(wrapper).trigger('keydown', { key: 'ArrowLeft' })
    await flushPromises()
    // Back on the facet it went into.
    expect(highlighted(wrapper)).toBe('Kind')

    await input(wrapper).trigger('keydown', { key: 'Enter' })
    await flushPromises()
    await input(wrapper).trigger('keydown', { key: 'Backspace' })
    await flushPromises()
    expect(highlighted(wrapper)).toBe('Kind')
    expect(lastFilter(wrapper)).toBeUndefined()
  })

  it('hands the text to the search over every project from the menu’s last row', async () => {
    const wrapper = field()
    await input(wrapper).setValue('  login form ')
    expect(options(wrapper)).toEqual([everywhere('login form')])
    // ↑ from no highlight reaches the last row, which is that search.
    await input(wrapper).trigger('keydown', { key: 'ArrowUp' })
    expect(highlighted(wrapper)).toBe(everywhere('login form'))
    await input(wrapper).trigger('keydown', { key: 'Enter' })
    expect(wrapper.emitted('find')).toEqual([['login form']])
    expect(input(wrapper).attributes('aria-expanded')).toBe('false')
    // The filter keeps its text: the board stays narrowed as it was.
    expect(lastFilter(wrapper)).toEqual({ text: '  login form ' })

    // A facet's step ends with it too.
    const inside = field()
    await input(inside).trigger('click')
    await option(inside, 'Label').trigger('click')
    await input(inside).setValue('ui')
    await option(inside, everywhere('ui')).trigger('click')
    expect(inside.emitted('find')).toEqual([['ui']])
  })

  it('closes the menu on Enter with nothing highlighted: the text filters already', async () => {
    const wrapper = field()
    await input(wrapper).setValue('login form')
    expect(input(wrapper).attributes('aria-expanded')).toBe('true')
    await input(wrapper).trigger('keydown', { key: 'Enter' })
    expect(input(wrapper).attributes('aria-expanded')).toBe('false')
    expect(lastFilter(wrapper)).toEqual({ text: 'login form' })
    expect(wrapper.emitted('find')).toBeUndefined()
  })

  it('says the menu’s rows in Russian', async () => {
    const wrapper = field(EMPTY_WORK_FILTER, 'ru')
    expect(input(wrapper).attributes('placeholder')).toBe('Поиск по номеру или названию')
    await input(wrapper).setValue('сборка')
    expect(options(wrapper)).toEqual(['Искать «сборка» во всех проектах'])
  })

  it('takes one step per Escape and keeps the press from what is behind it', async () => {
    const wrapper = field({ text: 'ui' })
    const behind = vi.fn()
    const escapeBehind = (event: KeyboardEvent) => event.key === 'Escape' && behind()
    document.addEventListener('keydown', escapeBehind)
    const element = input(wrapper).element as HTMLInputElement
    element.focus()
    await input(wrapper).trigger('keydown', { key: 'ArrowDown' })
    expect(input(wrapper).attributes('aria-expanded')).toBe('true')

    await input(wrapper).trigger('keydown', { key: 'Escape' })
    expect(input(wrapper).attributes('aria-expanded')).toBe('false')
    expect(element.value).toBe('ui')

    await input(wrapper).trigger('keydown', { key: 'Escape' })
    expect(element.value).toBe('')
    expect(document.activeElement).toBe(element)

    await input(wrapper).trigger('keydown', { key: 'Escape' })
    expect(document.activeElement).not.toBe(element)
    expect(behind).not.toHaveBeenCalled()
    document.removeEventListener('keydown', escapeBehind)
  })

  it('takes out no filter with Backspace: the ones that are on are not in sight there', async () => {
    const wrapper = field({ text: 'a', labels: ['ui'], kind: ['bug'] })
    const element = input(wrapper).element as HTMLInputElement
    element.focus()
    await input(wrapper).setValue('')
    await input(wrapper).trigger('keydown', { key: 'Backspace' })
    expect(lastFilter(wrapper)).toEqual({ text: '', labels: ['ui'], kind: ['bug'] })
  })

  it('comes to `/` from the page, but not from a text field or under a dialog', async () => {
    const wrapper = field()
    const element = input(wrapper).element as HTMLInputElement
    const other = document.createElement('textarea')
    document.body.append(other)
    other.focus()
    press(other)
    expect(document.activeElement).toBe(other)

    const dialog = document.createElement('div')
    dialog.setAttribute('aria-modal', 'true')
    document.body.append(dialog)
    press(document.body)
    expect(document.activeElement).not.toBe(element)
    dialog.remove()

    press(document.body)
    expect(document.activeElement).toBe(element)
  })

  it.each([false, true])(
    'routes `/` to the current visible pane (reversed: %s)',
    async (reverse) => {
      const first = field()
      const second = field()
      const panels = [first, second].map((wrapper) => {
        const panel = document.createElement('section')
        panel.dataset.workspacePanel = ''
        panel.dataset.workspaceActive = 'false'
        document.body.append(panel)
        panel.append(wrapper.element)
        return panel
      })
      const active = reverse ? 0 : 1
      const inactive = 1 - active
      const wrappers = [first, second]
      const chosen = panels[active]
      chosen.dataset.workspaceActive = 'true'
      panels[inactive].setAttribute('inert', '')
      const button = document.createElement('button')
      chosen.append(button)
      button.focus()
      press(button)
      expect(document.activeElement).toBe(input(wrappers[active]).element)
      expect(input(wrappers[inactive]).attributes('aria-expanded')).toBe('false')

      // Both visible: focus still chooses only its own pane, regardless of mount order.
      panels[inactive].removeAttribute('inert')
      button.focus()
      press(button)
      expect(document.activeElement).toBe(input(wrappers[active]).element)
      first.unmount()
      second.unmount()
      for (const panel of panels) panel.remove()
    },
  )
})
