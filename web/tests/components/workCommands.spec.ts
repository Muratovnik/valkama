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
    await guide.setProps({ view: 'kanban' })
    expect(shown()).toContain('?')
    expect(guide.text()).toContain('плитка')
    guide.unmount()
  })

  it('lists a key of the panel and the tabs only while it has something to act on', async () => {
    const nothing = {
      beside: false,
      closable: false,
      conversation: false,
      panes: false,
      rail: false,
      reader: false,
      undo: false,
    }
    const guide = mount(PlanningKeyHelp, {
      props: { open: true, writable: true, shell: nothing },
      global: {
        plugins: [createI18n({ legacy: false, locale: 'ru', messages })],
        stubs: { teleport: true },
      },
    })
    const shell = () => guide.findAll('[data-key-group="shell"] dd').map((key) => key.text())
    const order = 'Alt+Shift+↑ / Alt+Shift+↓'
    expect(guide.get('[data-key-group="shell"] h3').text()).toBe('Панель и вкладки')
    expect(shell()).toEqual([order])
    await guide.setProps({ shell: { ...nothing, rail: true } })
    expect(shell()).toEqual([order, '← / →', 'Enter'])
    await guide.setProps({ shell: { ...nothing, beside: true, closable: true } })
    expect(shell()).toEqual([order, '← / →', 'Alt+Shift+← / Alt+Shift+→', 'Delete'])
    await guide.setProps({ shell: { ...nothing, conversation: true } })
    expect(shell()).toEqual([order, 'Ctrl+F / ⌘F'])
    expect(guide.text()).toContain('Поиск по беседе')
    await guide.setProps({ shell: { ...nothing, closable: true, panes: true, reader: true } })
    expect(shell()).toEqual([order, 'Delete', 'Alt+↓', 'Esc', 'F6 / Shift+F6'])
    await guide.setProps({ shell: { ...nothing, undo: true } })
    expect(shell()).toEqual([order, 'Ctrl+Z / ⌘Z'])
    await guide.setProps({ shell: { ...nothing, panes: true } })
    // The search of a board's guide reaches this group too.
    await guide.setProps({ view: 'kanban' })
    await guide.get('input').setValue('F6')
    expect(guide.findAll('dt').map((term) => term.text())).toEqual([
      'Перейти в другую группу вкладок',
    ])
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
