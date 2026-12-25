import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'

import HistoryFilterBar from '@/widgets/work-item-inspector/components/HistoryFilterBar.vue'
import InspectorActivity from '@/widgets/work-item-inspector/components/InspectorActivity.vue'
import {
  groupHistory,
  matchesRecorded,
} from '@/widgets/work-item-inspector/utils/historyRecords.ts'

import type { WorkItem } from '@/shared/api/planningModel.ts'
import { createAppI18n, messages } from '@/shared/i18n/index.ts'
import type { AppLocale } from '@/shared/i18n/index.ts'
import { useSettingsStore } from '@/shared/stores/settingsStore.ts'
import ChoiceSelect from '@/shared/ui/ChoiceSelect.vue'
import VTextInput from '@/shared/ui/VTextInput.vue'

import { boardWorkflow } from '../fixtures/board.ts'
import { getButton, showTab, workItemFixture } from '../fixtures/workItem.ts'
import { textBefore } from '../support/documentOrder.ts'
import { mountInspector, useInspectorHarness } from '../support/inspectorHarness.ts'
import { present } from '../support/present.ts'
import { requestUrl } from '../support/request.ts'
import { namedSession, sessionNamesAnswer } from '../support/sessionNames.ts'
import { root } from '../support/threadCard.ts'

afterEach(() => {
  vi.unstubAllGlobals()
})

vi.mock('@/shared/api/planningApi.ts', async (load) => ({
  ...(await load<typeof import('@/shared/api/planningApi.ts')>()),
  fetchWorkItem: vi.fn(),
}))

function plugins(locale: AppLocale = 'en') {
  return [createAppI18n(locale)]
}

const NAMED = '5e551011-0000-4000-8000-000000000077'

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

const row = (action: WorkItem['events'][number]['action'], author: string, minute: string) => ({
  action,
  author,
  at: `2026-10-23T10:${minute}:30Z`,
  detail: `line ${minute} ${action}`,
  identity: unproved,
})

/** The proved identity of a write by the named conversation or by a subagent of it. */
const by = (agent: string | null) => ({
  state: 'confirmed' as const,
  source: 'mcp_meta' as const,
  session_id: NAMED,
  agent_id: agent,
})

describe('recorded history', () => {
  it('says who once over what they did in a row, and a name and a time once while they hold', () => {
    const item = activityItem()
    item.refs = []
    item.events = [
      row('labels_changed', 'A', '09'),
      row('labels_changed', 'A', '09'),
      row('labels_changed', 'A', '08'),
      row('linked', 'A', '08'),
      row('linked', 'B', '08'),
      row('linked', 'A', '08'),
    ]
    const page = mount(InspectorActivity, { props: { item }, global: { plugins: plugins() } })
    expect(page.findAll('.history-run').map((run) => run.get('.entry-author').text())).toEqual([
      'A',
      'B',
      'A',
    ])
    // Every line keeps its name and its time for a reader who hears it alone; what repeats the
    // line over it is not drawn.
    const drawn = (selector: string) =>
      page.findAll(selector).map((part) => !part.classes('visually-hidden'))
    expect(page.findAll('.feed > li')).toHaveLength(6)
    expect(drawn('.entry-title')).toEqual([true, false, false, true, true, true])
    expect(drawn('.entry-at > span')).toEqual([true, false, true, false, true, true])
    expect(page.findAll('.entry-title').map((part) => part.text())).toEqual([
      'Labels changed',
      'Labels changed',
      'Labels changed',
      'Relationship added',
      'Relationship added',
      'Relationship added',
    ])
    page.unmount()
  })

  it('offers and finds those who made the records by the names they are signed with', async () => {
    vi.stubGlobal('fetch', async (url: RequestInfo | URL) =>
      requestUrl(url).includes('/api/planning/sessions')
        ? sessionNamesAnswer([namedSession(NAMED, { title: 'Move the export' })])
        : Response.json({}, { status: 404 }),
    )
    const item = activityItem()
    item.refs = []
    item.events = [
      { ...row('labels_changed', 'claude', '09'), identity: by(null) },
      { ...row('linked', 'claude', '08'), identity: by('first') },
      { ...row('unlinked', 'claude', '07'), identity: by('second') },
      row('released', 'valkama', '06'),
    ]
    const page = mount(InspectorActivity, { props: { item }, global: { plugins: plugins() } })
    await vi.waitFor(() => expect(page.text()).toContain('Move the export'))
    const author = page.getComponent(ChoiceSelect)
    // Two subagents of one conversation read the same, so they are one choice.
    const { options } = author.props() as { options: { label: string; value: string }[] }
    expect(options.map(({ label }) => label)).toEqual([
      'All authors',
      'Move the export',
      'Subagent · Move the export',
      'Valkama',
    ])
    author.vm.$emit('update:modelValue', options[2]?.value)
    await page.vm.$nextTick()
    expect(page.findAll('.feed > li')).toHaveLength(2)
    author.vm.$emit('update:modelValue', '')
    await page.getComponent(VTextInput).setValue('move the export')
    expect(page.findAll('.feed > li')).toHaveLength(3)
    page.unmount()
  })

  it('draws a choice only where it tells records apart', async () => {
    const item = activityItem()
    const page = mount(InspectorActivity, { props: { item }, global: { plugins: plugins() } })
    const choices = () =>
      page
        .findAllComponents(ChoiceSelect)
        .map((choice) => choice.get('button').attributes('aria-label'))
    expect(choices()).toEqual(['Record category', 'Author'])
    const alone = activityItem()
    alone.refs = []
    alone.events = alone.events.slice(0, 1)
    await page.setProps({ item: alone })
    expect(choices()).toEqual([])
    expect(page.findComponent(VTextInput).exists()).toBe(true)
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
  ] as const)(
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

  it('searches nested recorded text', () => {
    const record = { refs: [{ value: 'abc-123' }], result: { oracle: 'Evidence beyond preview' } }
    expect(matchesRecorded(record, 'ABC-123')).toBe(true)
    expect(matchesRecorded(record, ' BEYOND PREVIEW ')).toBe(true)
    expect(matchesRecorded(record, 'missing-field-value')).toBe(false)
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
    // The substance stands on the line beside its name, behind no button.
    expect(wrapper.findAll('li button')).toHaveLength(0)
    expect(wrapper.get('li .entry-detail').text()).toBe('retained')
    expect(wrapper.get('li > .entry-title').text()).toBe('System event: future_action')
    wrapper.unmount()
  })

  // A permanent explanation is not placed: History opens with what it holds
  // and the controls that filter it, never a paragraph saying what the search searches.
  it('opens History with its records, not a paragraph about them', () => {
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
  })
})

describe('the card’s history filters', () => {
  useInspectorHarness()

  it('restores the history filters on tab return', async () => {
    vi.stubGlobal('fetch', vi.fn<typeof globalThis.fetch>().mockResolvedValue(Response.error()))
    const wrapper = mountInspector(workItemFixture('History task', 1))
    await showTab(wrapper, 'History')
    await wrapper.getComponent(HistoryFilterBar).getComponent(VTextInput).setValue('needle')
    wrapper.getComponent(HistoryFilterBar).vm.$emit('update:selected', { author: 'B' })
    await showTab(wrapper, 'Relations')
    expect(wrapper.findComponent(HistoryFilterBar).exists()).toBe(false)

    await showTab(wrapper, 'History')
    expect(wrapper.getComponent(HistoryFilterBar).props()).toMatchObject({
      query: 'needle',
      selected: { author: 'B' },
    })
    wrapper.unmount()
  })
})
