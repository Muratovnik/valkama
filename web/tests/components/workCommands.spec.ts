import { createI18n } from 'vue-i18n'

import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'

import PlanningKeyHelp from '@/pages/planning/PlanningKeyHelp.vue'

import { taskShortcut, WORK_COMMANDS } from '@/entities/work-item/utils/workCommands.ts'

import { messages } from '@/shared/i18n/index.ts'

function press(
  target: HTMLElement,
  key: string,
  code: string,
  { writable = true, ...extra }: KeyboardEventInit & { writable?: boolean } = {},
) {
  let answer: ReturnType<typeof taskShortcut> = null
  target.addEventListener(
    'keydown',
    (event) => {
      answer = taskShortcut(event, writable)
    },
    { once: true },
  )
  target.dispatchEvent(
    new KeyboardEvent('keydown', { bubbles: true, cancelable: true, code, key, ...extra }),
  )
  return answer
}

describe('task commands', () => {
  it('only accepts single keys from the focused task, on Russian and English layouts', () => {
    const tile = document.createElement('button')
    tile.className = 'tile-open'
    expect(press(tile, 'n', 'KeyN')).toBe('create')
    expect(press(tile, 'т', 'KeyN')).toBe('create')
    expect(press(tile, '?', 'Slash', { writable: false, shiftKey: true })).toBe('help')
    expect(press(tile, '?', 'Digit7', { writable: false, shiftKey: true })).toBe('help')
    expect(press(tile, 'т', 'KeyN', { writable: false })).toBeNull()
    expect(press(tile, 'n', 'KeyN', { ctrlKey: true })).toBeNull()
    expect(press(tile, 'n', 'KeyN', { isComposing: true })).toBeNull()
    expect(press(document.createElement('input'), '?', 'Slash')).toBeNull()
    expect(press(document.createElement('textarea'), 'т', 'KeyN')).toBeNull()
  })

  it('only advertises commands available away from a board', async () => {
    const guide = mount(PlanningKeyHelp, {
      props: { open: true, writable: true },
      global: {
        plugins: [createI18n({ legacy: false, locale: 'ru', messages })],
        stubs: { teleport: true },
      },
    })
    const shown = () => guide.findAll('dd').map((key) => key.text())
    expect(shown()).toEqual(['Ctrl+K / ⌘K'])
    expect(guide.text()).not.toContain('плитка')
    await guide.setProps({ paired: true })
    expect(shown()).toEqual(['Ctrl+K / ⌘K', 'F6 / Shift+F6'])
    await guide.setProps({ paired: false, view: 'kanban' })
    expect(shown()).toContain('?')
    expect(guide.text()).toContain('плитка')
    guide.unmount()
  })

  it('lists only active commands on the view and finds them by the menu language', async () => {
    const guide = mount(PlanningKeyHelp, {
      props: { open: true, writable: false, view: 'list' },
      global: {
        plugins: [createI18n({ legacy: false, locale: 'ru', messages })],
        stubs: { teleport: true },
      },
    })
    expect(guide.text()).toContain('Перейти на страницу строк')
    expect(guide.text()).not.toContain('N / Т')
    await guide.get('input').setValue('открыть')
    expect(guide.get('dl').text()).toContain(WORK_COMMANDS.open.keys[0])
    expect(guide.get('dl').text()).not.toContain('PageDown')
    await guide.get('input').setValue('')
    await guide.setProps({ view: 'kanban', writable: true })
    expect(guide.get('dl').text()).toContain('N / Т')
    expect(guide.get('dl').text()).not.toContain('PageDown')
    guide.unmount()
  })

  it.each([
    { locale: 'en', find: 'Find in the list', next: 'Next match', previous: 'Previous match' },
    {
      locale: 'ru',
      find: 'Поиск по списку',
      next: 'Следующее совпадение',
      previous: 'Предыдущее совпадение',
    },
  ])('searches by shortcut in $locale and scopes list find to the list', async (words) => {
    const guide = mount(PlanningKeyHelp, {
      props: { open: true, writable: true, view: 'list' },
      global: {
        plugins: [createI18n({ legacy: false, locale: words.locale, messages })],
        stubs: { teleport: true },
      },
    })
    const query = guide.get('input')
    const labels = () => guide.findAll('dt').map((term) => term.text())
    try {
      await query.setValue('cTrL + f')
      expect(labels()).toEqual([words.find])
      expect(guide.get('dd').text()).toBe('Ctrl+F / ⌘F')
      await query.setValue('F3')
      expect(labels()).toEqual([words.next, words.previous])
      await query.setValue('SHIFT+F3')
      expect(labels()).toEqual([words.previous])
      await guide.setProps({ view: 'kanban' })
      expect(labels()).toEqual([])
      await query.setValue('Ctrl+F')
      expect(labels()).toEqual([])
    } finally {
      guide.unmount()
    }
  })
})
