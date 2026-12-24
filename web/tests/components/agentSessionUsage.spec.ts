import { h } from 'vue'
import { createI18n } from 'vue-i18n'

import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import AgentSessionUsage from '@/widgets/work-item-inspector/components/AgentSessionUsage.vue'
import InspectorAgents from '@/widgets/work-item-inspector/components/InspectorAgents.vue'
import InspectorTreeSessions from '@/widgets/work-item-inspector/components/InspectorTreeSessions.vue'

import { fetchSessionUsage } from '@/shared/api/planningUsageApi.ts'
import { messages, pluralRules } from '@/shared/i18n/index.ts'
import { LOADING_DELAY_MS, LOADING_MIN_SHOWN_MS } from '@/shared/ui/loadingPresence.ts'
import SessionLink from '@/shared/ui/SessionLink.vue'

import { PARENT_SESSION, richUsage, sessionUsage } from '../fixtures/usage.ts'
import { mountSummary } from './usageSummaryHost.ts'

vi.mock('@/shared/api/planningUsageApi.ts', async (load) => ({
  ...(await load<typeof import('@/shared/api/planningUsageApi.ts')>()),
  fetchSessionUsage: vi.fn(),
}))

describe('the parent conversation on Agents', () => {
  const [child, main] = richUsage().agents
  const roster = (runs: (typeof child)[], locale: 'ru' | 'en' = 'en') =>
    mountSummary(richUsage({ agents: runs }), {
      locale,
      part: () => h(InspectorAgents, { agents: [] }),
    })

  it('retries only the failed session from its own alert', async () => {
    const fetch = vi
      .mocked(fetchSessionUsage)
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValue(sessionUsage())
    const view = mountSummary(richUsage({ agents: [main] }), {
      part: () => h(InspectorAgents, { agents: [], analytics: true }),
    })
    await flushPromises()
    const retry = view.get('[role="alert"] button')
    expect(retry.text()).toBe('Retry')
    await retry.trigger('click')
    await flushPromises()
    expect(fetch.mock.calls.map(([id]) => id)).toEqual([PARENT_SESSION, PARENT_SESSION])
    expect(view.find('[role="alert"]').exists()).toBe(false)
    expect(view.get('.session-usage-row').text()).toBeTruthy()
    view.unmount()
  })

  it.each([
    ['ru', 'Основной агент'],
    ['en', 'Main agent'],
  ] as const)('shows a lone main agent as its own conversation in %s', (locale, title) => {
    const view = roster([main], locale)
    const parent = view.get('.agent-group-head')
    expect(parent.text()).toContain(title)
    expect(view.getComponent(SessionLink).props('session')).toBe(PARENT_SESSION)
    expect(view.text().split(title)).toHaveLength(2)
    expect(view.find('ul').exists()).toBe(false)
  })

  it('keeps the parent above its children even when a child spent more', () => {
    const view = roster([child, main])
    expect(view.get('.agent-group-head').text()).toContain('Main agent')
    const children = view.get('ul').findAll('li')
    expect(children).toHaveLength(1)
    // No record of its launch is kept, so its id names it and the row says how it is known.
    expect(children[0].get('.agent-name').text()).toBe('Subagentagent000')
    expect(children[0].get('.agent-source').text()).toContain('No record of its start is kept')
    expect(children[0].getComponent(SessionLink).props('agent')).toBe(child.agent_id)
    const onlyChild = roster([child])
    expect(onlyChild.get('.agent-group-head').text()).toContain('Session')
    expect(onlyChild.text()).not.toContain('Main agent')
  })

  it('uses the same parent link for a run recorded only under a subtask', () => {
    const view = mountSummary(richUsage({ scope: 'tree', agents: [child, main] }), {
      container: true,
      part: () => h(InspectorTreeSessions, { ownKeys: new Set<string>() }),
    })
    const parent = view.get('li')
    expect(parent.text()).toContain('Main agent')
    expect(parent.findAll('.tree-agent').map((run) => run.text())).toEqual(['Subagent agent000'])
    expect(
      view
        .findAllComponents(SessionLink)
        .map((link) => [link.props('session'), link.props('agent')]),
    ).toEqual([
      [PARENT_SESSION, undefined],
      [PARENT_SESSION, child.agent_id],
    ])
  })
})

const i18n = createI18n({ legacy: false, locale: 'en', messages, pluralRules })

function reading() {
  return mount(AgentSessionUsage, {
    global: { plugins: [i18n] },
    props: { session: null, waiting: true, failed: false },
  })
}

describe('the first read of a session and its replacements', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('reserves the rows immediately but never flashes the wait on a quick answer', async () => {
    const row = reading()
    await vi.advanceTimersByTimeAsync(LOADING_DELAY_MS - 1)
    expect(row.get('.session-usage').attributes('aria-busy')).toBe('true')
    expect(row.get('.session-progress').attributes('aria-hidden')).toBe('true')
    expect(row.findAll('.session-placeholder')).toHaveLength(3)
    await row.setProps({ waiting: false, session: sessionUsage() })
    expect(row.find('.session-progress').exists()).toBe(false)
    expect(row.findAll('.session-usage-row')).toHaveLength(3)
    await vi.advanceTimersByTimeAsync(LOADING_DELAY_MS)
    expect(row.find('[aria-busy]').exists()).toBe(false)
    row.unmount()
  })

  it('answers in as many rows as it reserved when every run is on a task', async () => {
    const row = reading()
    const whole = sessionUsage()
    const by_item = whole.by_item.filter((line) => line.work_item_id !== null)
    expect(by_item.length).toBeLessThan(whole.by_item.length)
    await row.setProps({ waiting: false, session: { ...whole, by_item } })
    const rows = row.findAll('.session-usage-row').map((line) => line.text())
    expect(rows).toHaveLength(3)
    expect(rows[2]).toBe('No tasknone')
    row.unmount()
  })

  it('keeps the wait readable and replaces it with the entire answer at once', async () => {
    const row = reading()
    await vi.advanceTimersByTimeAsync(LOADING_DELAY_MS)
    expect(row.get('.session-progress').attributes('aria-hidden')).toBeUndefined()
    expect(row.text()).toContain('Loading')
    await row.setProps({ waiting: false, session: sessionUsage() })
    await vi.advanceTimersByTimeAsync(LOADING_MIN_SHOWN_MS - 1)
    expect(row.find('.session-usage-row').exists()).toBe(false)
    // The line of its links is kept, and says nothing.
    expect(row.get('.session-links').attributes('aria-hidden')).toBe('true')
    expect(row.find('.session-links a').exists()).toBe(false)
    expect(row.get('.session-usage').attributes('aria-busy')).toBe('true')
    await vi.advanceTimersByTimeAsync(1)
    expect(row.find('.session-progress').exists()).toBe(false)
    expect(row.find('.session-links a').exists()).toBe(true)
    const totals = row.get('.session-usage-row').text()
    await row.setProps({ waiting: true })
    await vi.advanceTimersByTimeAsync(LOADING_DELAY_MS)
    expect(row.find('.session-progress').exists()).toBe(false)
    expect(row.get('.session-usage-row').text()).toBe(totals)
    await row.setProps({ waiting: false, failed: true })
    expect(row.get('.session-usage-row').text()).toBe(totals)
    expect(row.find('[role="alert"]').exists()).toBe(true)
    row.unmount()
  })

  it('does not append an error to the placeholder or leave empty rows after failure', async () => {
    const row = reading()
    await vi.advanceTimersByTimeAsync(LOADING_DELAY_MS)
    await row.setProps({ waiting: false, failed: true })
    expect(row.find('[role="alert"]').exists()).toBe(false)
    await vi.advanceTimersByTimeAsync(LOADING_MIN_SHOWN_MS)
    expect(row.find('.session-progress').exists()).toBe(false)
    expect(row.find('.session-usage-row').exists()).toBe(false)
    expect(row.find('[role="alert"]').exists()).toBe(true)
    row.unmount()
  })
})
