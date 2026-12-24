import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'

import McpUsageNote from '@/widgets/work-item-inspector/components/McpUsageNote.vue'

import { readAddress } from '@/shared/api/analyticsAddress.ts'
import { parsePlatformRoute } from '@/shared/api/platformRoute.ts'
import { i18n, messages } from '@/shared/i18n/index.ts'

import { counts, item } from '../fixtures/mcpActivity.ts'
import { namedSession, sessionNamesAnswer } from '../support/sessionNames.ts'

afterEach(() => vi.unstubAllGlobals())

describe('MCP activity on a task or session', () => {
  it.each([
    [
      'ru',
      {
        task: 'Журнал MCP по этой задаче',
        whole: 'Журнал MCP по сессии Build the demo',
        said: 'Успешных вызовов инструментов записи — 3.',
        log: 'Журнал MCP 3',
      },
    ],
    [
      'en',
      {
        task: 'MCP log for this task',
        whole: 'MCP log for session Build the demo',
        said: 'Successful write tool calls — 3.',
        log: 'MCP log 3',
      },
    ],
  ] as const)(
    'leads to the journal of one task or session by its name, and only counts a tree’s in %s',
    async (locale, { task, whole, said, log }) => {
      i18n.global.locale.value = locale
      const part = mount(McpUsageNote, {
        props: { counts, measured: false, scope: 'item', value: item },
        global: { plugins: [i18n] },
      })
      try {
        const words = () => part.text().replaceAll('\u{A0}', ' ')
        expect(part.get('a').text()).toBe(log)
        expect(part.get('a').attributes('aria-label')).toBe(task)
        // The count is the link's: no sentence says it again.
        expect(words()).not.toContain(said)
        const session = 'abcd1234-5678-4000-8000-012345678901'
        const known = [namedSession(session, { title: 'Build the demo' })]
        vi.stubGlobal('fetch', async () => sessionNamesAnswer(known))
        await part.setProps({ scope: 'session', value: session })
        await flushPromises()
        expect(part.get('a').attributes('aria-label')).toBe(whole)
        const selected = readAddress(
          parsePlatformRoute(part.get('a').attributes('href') ?? '').state,
        )
        expect(selected.filters.executor).toEqual([session])
        expect(selected.filters.work_item).toBeUndefined()
        await part.setProps({ scope: 'tree', value: item })
        expect(words()).toContain(said)
        expect(part.find('a').exists()).toBe(false)
        await part.setProps({ scope: 'chain' })
        expect(words()).toContain(said)
        expect(part.find('a').exists()).toBe(false)
        await part.setProps({
          scope: 'session',
          value: session,
          counts: { ...counts, first_at: null },
        })
        expect(words()).toContain(said)
        expect(part.find('a').exists()).toBe(false)
      } finally {
        part.unmount()
      }
    },
  )

  it.each(['ru', 'en'] as const)(
    'keeps neighbouring session counts separate in %s',
    async (locale) => {
      i18n.global.locale.value = locale
      const mixed = { ...counts, sessions: 2, pairs: 2, measured_pairs: 1, partial_sessions: 1 }
      const note = mount(McpUsageNote, {
        props: { counts: mixed, measured: true, scope: 'item', value: item },
        global: { plugins: [i18n] },
      })
      try {
        const read = () => note.get('span').text().replaceAll('\u{A0}', ' ')
        const log = locale === 'ru' ? 'Журнал MCP 3' : 'MCP log 3'
        const missing =
          locale === 'ru'
            ? 'Сессий без измерений расхода: 1.'
            : 'Sessions without usage measurements: 1.'
        const partial =
          locale === 'ru'
            ? 'Сессий с неполными замерами — 1.'
            : 'Sessions with partial coverage: 1.'
        expect(read()).toBe(log + [missing, partial].join(' '))
        await note.setProps({ counts: { ...mixed, without_usage: 0 } })
        expect(read()).toBe(log + partial)
        await note.setProps({ counts, measured: false })
        expect(read()).toBe(log + messages[locale].mcpActivity.noMeter)
        await note.setProps({ counts: { ...counts, without_usage: 0 }, measured: true })
        expect(read()).toBe(log)
      } finally {
        note.unmount()
      }
    },
  )

  it('links the write count to the activity for its own item', () => {
    i18n.global.locale.value = 'en'
    const part = mount(McpUsageNote, {
      props: { counts, measured: false, scope: 'item', value: item },
      global: { plugins: [i18n] },
    })
    try {
      expect(part.text()).toContain(messages.en.mcpActivity.noMeter)
      const href = part.get('a').attributes('href')
      if (!href) throw new Error('Missing link to MCP activity')
      const target = readAddress(parsePlatformRoute(href).state)
      expect(target.by).toBe('mcp_activity')
      expect(target.filters.work_item).toEqual([item])
    } finally {
      part.unmount()
    }
  })
})
