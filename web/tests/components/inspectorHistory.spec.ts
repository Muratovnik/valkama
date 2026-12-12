import { createI18n } from 'vue-i18n'

import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'

import HistoryFilterBar from '@/widgets/work-item-inspector/components/HistoryFilterBar.vue'
import InspectorActivity from '@/widgets/work-item-inspector/components/InspectorActivity.vue'
import InspectorExecution from '@/widgets/work-item-inspector/components/InspectorExecution.vue'
import {
  groupHistory,
  matchesRecorded,
} from '@/widgets/work-item-inspector/utils/historyRecords.ts'

import { validateHistory } from '@/shared/api/executionModel.ts'
import type { WorkItem } from '@/shared/api/planningModel.ts'
import { messages } from '@/shared/i18n/index.ts'
import { useSettingsStore } from '@/shared/stores/settingsStore.ts'
import ChoiceSelect from '@/shared/ui/ChoiceSelect.vue'
import VDisclosure from '@/shared/ui/VDisclosure.vue'
import VTextInput from '@/shared/ui/VTextInput.vue'

import { executionHistory } from '../browser/executionFixtures.ts'
import { boardWorkflow } from '../fixtures/board.ts'
import { getButton, showTab, workItemFixture } from '../fixtures/workItem.ts'
import { textBefore } from '../support/documentOrder.ts'
import { mountInspector, useInspectorHarness } from '../support/inspectorHarness.ts'
import { present } from '../support/present.ts'
import { requestUrl } from '../support/request.ts'
import { root } from '../support/threadCard.ts'

afterEach(() => {
  vi.unstubAllGlobals()
})

vi.mock('@/shared/api/planningApi.ts', async (load) => ({
  ...(await load<typeof import('@/shared/api/planningApi.ts')>()),
  fetchWorkItem: vi.fn(),
}))
vi.mock('@/shared/api/executionApi.ts', async (load) => ({
  ...(await load<typeof import('@/shared/api/executionApi.ts')>()),
  fetchExecutionHistory: vi.fn(),
}))

function plugins(locale = 'en') {
  return [
    createI18n({
      legacy: false,
      locale,
      messages,
    }),
  ]
}

/** What an event carries when no call proved who wrote it. */
const unproved = { state: 'unconfirmed', source: null, session_id: null, agent_id: null } as const

function activityItem() {
  const item = workItemFixture('History task', 1)
  item.events = [
    {
      action: 'created',
      author: 'A',
      at: '2026-10-22T10:00:00Z',
      detail: 'earlier',
      identity: unproved,
    },
    {
      action: 'claimed',
      author: 'B',
      at: '2026-10-23T10:00:00Z',
      detail: 'needle in detail',
      identity: unproved,
    },
  ]
  item.refs = [
    {
      kind: 'url',
      value: 'https://example.com/sha-hidden-123',
      label: 'delivery',
      author: 'A',
      at: '2026-10-23T11:00:00Z',
    },
  ]
  return item
}

describe('recorded history', () => {
  it('folds consecutive edits by one author and keeps holder changes, cancellation and every original time', async () => {
    const item = activityItem()
    item.refs = []
    item.events = (
      ['labels_changed', 'labels_changed', 'taken_over', 'labels_changed', 'transitioned'] as const
    ).map((action, index) => ({
      action,
      author: 'A',
      at: `2026-10-23T10:0${9 - index}:00Z`,
      detail: `original ${index}`,
      identity: unproved,
    }))
    const page = mount(InspectorActivity, { props: { item }, global: { plugins: plugins() } })
    const reveal = page.getComponent(VDisclosure)
    expect(reveal.get('button').attributes('aria-expanded')).toBe('false')
    expect(
      page.findAll('.feed > li').filter((row) => row.text().includes('Claim transferred')),
    ).toHaveLength(1)
    await reveal.get('button').trigger('click')
    expect(reveal.findAll('.entry-at')).toHaveLength(2)
    expect(reveal.text()).toContain('original 0')
    expect(reveal.text()).toContain('original 1')
    await page.getComponent(VTextInput).setValue('original')
    expect(page.findComponent(VDisclosure).exists()).toBe(false)
    expect(page.findAll('.entry-at')).toHaveLength(5)
    page.unmount()
  })

  it('loads the selected record by item and event id and reports an unavailable or mismatched record', async () => {
    const item = activityItem()
    const sample = present(item.events[0], 'sample history event')
    const fetch = vi.fn(
      async (_input: RequestInfo | URL) =>
        new Response(
          JSON.stringify({
            work_item: {
              reference: item.reference,
              events: [{ ...sample, event_id: 61, detail: 'exact original' }],
            },
          }),
          { status: 200 },
        ),
    )
    vi.stubGlobal('fetch', fetch)
    const page = mount(InspectorActivity, {
      props: { item, eventId: 61, exactReadable: true },
      global: { plugins: plugins() },
    })
    await flushPromises()
    const url = requestUrl(present(fetch.mock.calls[0]?.[0], 'exact event URL'))
    expect(url).toContain('event_id=61')
    expect(url).toContain(item.work_item_id)
    expect(page.text()).toContain('exact original')
    await page.setProps({ eventId: 72 })
    await flushPromises()
    expect(page.text()).toContain('The event could not be loaded.')
    expect(page.text()).not.toContain('exact original')
    page.unmount()
  })

  it.each([
    {
      locale: 'en',
      failed: 'The event could not be loaded.',
      retry: 'Retry',
      missing: 'This event is unavailable',
      readOnly: 'primary store',
    },
    {
      locale: 'ru',
      failed: 'Не удалось загрузить событие.',
      retry: 'Повторить',
      missing: 'Это событие недоступно',
      readOnly: 'основном хранилище',
    },
  ])(
    'only offers a retry for an exact-event read failure in $locale',
    async ({ locale, failed, retry, missing, readOnly }) => {
      const fetch = vi
        .fn<typeof globalThis.fetch>()
        .mockResolvedValueOnce(Response.json({ error: 'offline' }, { status: 503 }))
        .mockResolvedValueOnce(Response.json({ error: 'not found' }, { status: 404 }))
      vi.stubGlobal('fetch', fetch)
      const page = mount(InspectorActivity, {
        props: { item: activityItem(), eventId: 61, exactReadable: true },
        global: { plugins: plugins(locale) },
      })
      await flushPromises()
      expect(page.text()).toContain(failed)
      await getButton(page, retry).trigger('click')
      await flushPromises()
      expect(page.text()).toContain(missing)
      expect(page.findAll('button').map((button) => button.text())).not.toContain(retry)
      await page.setProps({ exactReadable: false })
      expect(page.text()).toContain(readOnly)
      expect(fetch).toHaveBeenCalledTimes(2)
      page.unmount()
    },
  )

  it('orders dates newest first, preserves ties and puts unknown times last', () => {
    const records = [
      { id: 'unknown', at: 'not a date' },
      { id: 'old', at: '2026-10-22T10:00:00Z' },
      { id: 'first', at: '2026-10-23T10:00:00Z' },
      { id: 'second', at: '2026-10-23T10:00:00Z' },
    ]
    const groups = groupHistory(records, (entry) => entry.at)
    expect(groups.map((group) => group.records.map((entry) => entry.id))).toEqual([
      ['first', 'second'],
      ['old'],
      ['unknown'],
    ])
    expect(groups.at(-1)?.date).toBeNull()
    expect(records[0]?.id).toBe('unknown')
  })

  it('searches nested recorded results, evidence and session context', () => {
    const attempt = present(validateHistory(executionHistory).executions[0], 'execution')
    expect(
      matchesRecorded(attempt, present(attempt.sessions[0], 'session').session_id.toUpperCase()),
    ).toBe(true)
    expect(
      matchesRecorded({ result: { oracle: 'Evidence beyond preview' } }, ' BEYOND PREVIEW '),
    ).toBe(true)
    expect(matchesRecorded(attempt, 'missing-field-value')).toBe(false)
  })

  it('filters full activity fields, distinguishes no matches and resets for a different item', async () => {
    const wrapper = mount(InspectorActivity, {
      props: { item: activityItem() },
      global: { plugins: plugins() },
    })
    expect(wrapper.findAll('li').map((entry) => entry.text())).toEqual([
      expect.stringContaining('sha-hidden-123'),
      expect.stringContaining('needle in detail'),
      expect.stringContaining('earlier'),
    ])
    await wrapper.getComponent(VTextInput).setValue('sha-hidden-123')
    expect(wrapper.findAll('li')).toHaveLength(1)
    await present(wrapper.findAllComponents(ChoiceSelect)[0], 'category filter').vm.$emit(
      'update:modelValue',
      'event',
    )
    expect(wrapper.text()).toContain('No matching records')
    const next = activityItem()
    next.work_item_id = '00000000-0000-4000-8000-000000000321'
    await wrapper.setProps({ item: next })
    expect(wrapper.findAll('li')).toHaveLength(3)
    present(wrapper.findAllComponents(ChoiceSelect)[1], 'author filter').vm.$emit(
      'update:modelValue',
      'B',
    )
    await wrapper.vm.$nextTick()
    expect(wrapper.findAll('li')).toHaveLength(1)
    expect(wrapper.get('li').text()).toContain('needle in detail')
    await wrapper.setProps({ item: workItemFixture('Empty', 1) })
    expect(wrapper.text()).toContain(messages.en.workItem.noActivity)
    wrapper.unmount()
  })

  it('says a mark and a link in words, finds them by those words and by the record', async () => {
    const item = activityItem()
    item.comments = [root(5436, { body: 'Export claims' })]
    item.events = [
      {
        action: 'comment_resolved',
        author: 'A',
        at: '2026-10-23T12:00:00Z',
        detail: '5436: later',
        identity: unproved,
      },
      {
        action: 'linked',
        author: 'A',
        at: '2026-10-23T11:30:00Z',
        detail: 'blocks from MAIN-8',
        identity: unproved,
      },
    ]
    item.refs = []
    const wrapper = mount(InspectorActivity, { props: { item }, global: { plugins: plugins() } })
    const rows = () => wrapper.findAll('.entry-detail').map((entry) => entry.text())
    expect(rows()).toEqual(['Thread “Export claims” · decision: later', 'Blocked by MAIN-8'])
    await wrapper.getComponent(VTextInput).setValue('Export claims')
    expect(rows()).toEqual(['Thread “Export claims” · decision: later'])
    await wrapper.getComponent(VTextInput).setValue('5436')
    expect(wrapper.findAll('li')).toHaveLength(1)
    wrapper.unmount()
  })

  it('names a transition’s state as the card’s workflow and the owner’s choice have it', async () => {
    const item = activityItem()
    item.events = [
      {
        action: 'transitioned',
        author: 'A',
        at: '2026-10-23T12:00:00Z',
        detail: 'dev: started',
        identity: unproved,
      },
    ]
    item.refs = []
    const wrapper = mount(InspectorActivity, {
      props: { item, workflow: boardWorkflow },
      global: { plugins: plugins() },
    })
    const row = () => wrapper.get('.entry-detail').text()
    expect(row()).toBe('In progress: started')
    useSettingsStore().settings.stateNames = 'workflow'
    await wrapper.vm.$nextTick()
    expect(row()).toBe('Dev: started')
    // The record stays searchable by the key it holds.
    await wrapper.getComponent(VTextInput).setValue('dev: started')
    expect(wrapper.findAll('li')).toHaveLength(1)
    wrapper.unmount()
  })

  it('renders unknown action and timestamp honestly and shows the recorded detail on the row', () => {
    const item = activityItem()
    item.events = [
      { action: 'future_action', at: 'unknown timestamp', author: 'A', detail: 'retained' },
    ] as unknown as WorkItem['events']
    item.refs = []
    const wrapper = mount(InspectorActivity, { props: { item }, global: { plugins: plugins() } })
    expect(wrapper.text()).toContain('System event: future_action')
    expect(wrapper.text()).toContain('Unknown date')
    expect(wrapper.text()).toContain('unknown timestamp')
    // The substance is the row's second line, not hidden behind a disclosure.
    expect(wrapper.findComponent(VDisclosure).exists()).toBe(false)
    expect(wrapper.get('li .entry-detail').text()).toBe('retained')
    expect(wrapper.get('li > .entry-line').text()).toContain('System event: future_action')
    wrapper.unmount()
  })

  // A permanent explanation is not placed: History and Executions open with what they hold
  // and the controls that filter it, never a paragraph saying what the search searches.
  it('opens History and Executions with their records, not a paragraph about them', () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('{}', { status: 200 })),
    )
    const activity = mount(InspectorActivity, {
      props: { item: activityItem() },
      global: { plugins: plugins() },
    })
    expect(textBefore(activity.element, activity.findComponent(HistoryFilterBar).element)).toBe('')
    expect(activity.text()).not.toContain('Searches only')
    activity.unmount()

    const attempt = present(validateHistory(executionHistory).executions[0], 'execution')
    const executions = mount(InspectorExecution, {
      props: {
        identity: 'item-a',
        busy: false,
        error: '',
        executions: [attempt],
        loading: false,
        writable: true,
      },
      global: { plugins: plugins() },
    })
    // Only the heading and the actions come before the records' filter.
    expect(executions.get('h3').text()).toBe('Executions')
    expect(textBefore(executions.element, executions.findComponent(HistoryFilterBar).element)).toBe(
      executions.get('h3').text() + executions.get('.execution-actions').text(),
    )
    expect(executions.text()).not.toContain('Searches only')
    expect(executions.text()).not.toContain('Every attempt at this item')
    executions.unmount()
  })
})

describe('the card’s history filters', () => {
  useInspectorHarness()

  it('restores independent activity and execution filters on tab return', async () => {
    vi.stubGlobal('fetch', vi.fn<typeof globalThis.fetch>().mockResolvedValue(Response.error()))
    const wrapper = mountInspector(workItemFixture('History task', 1))
    await showTab(wrapper, 'System events')
    await wrapper.getComponent(HistoryFilterBar).getComponent(VTextInput).setValue('needle')
    wrapper.getComponent(HistoryFilterBar).vm.$emit('update:selected', { author: 'B' })
    await showTab(wrapper, 'Execution')
    const execution = wrapper.getComponent(InspectorExecution)
    execution.vm.$emit('update:query', 'agent attempt')
    execution.vm.$emit('update:selected', { status: 'failed' })

    await showTab(wrapper, 'System events')
    expect(wrapper.getComponent(HistoryFilterBar).props()).toMatchObject({
      query: 'needle',
      selected: { author: 'B' },
    })
    await showTab(wrapper, 'Execution')
    expect(wrapper.getComponent(InspectorExecution).props()).toMatchObject({
      query: 'agent attempt',
      selected: { status: 'failed' },
    })
    wrapper.unmount()
  })
})
