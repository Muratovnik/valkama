import { createPinia } from 'pinia'

import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'

import McpActivityPanel from '@/pages/analytics/components/McpActivityPanel.vue'

import McpUsageNote from '@/widgets/work-item-inspector/components/McpUsageNote.vue'

import {
  DEFAULT_VIEW,
  MCP_ACTIVITY_SECTION,
  readAddress,
  writeAddress,
} from '@/shared/api/analyticsAddress.ts'
import type { AnalyticsView } from '@/shared/api/analyticsAddress.ts'
import { validateMcpActivity } from '@/shared/api/analyticsMcpApi.ts'
import { parsePlatformRoute } from '@/shared/api/platformRoute.ts'
import { i18n, messages } from '@/shared/i18n/index.ts'

import { requestUrl } from '../support/request.ts'

const at = '2031-02-01T10:00:00Z'
const item = '77d626f0-e81c-44d0-9260-ce2aaea23ef1'
const counts = {
  pairs: 1,
  measured_pairs: 0,
  partial_sessions: 0,
  writes: 3,
  tunnel_writes: 1,
  unconfirmed_writes: 1,
  sessions: 1,
  without_usage: 1,
  first_at: at,
  last_at: at,
}
const envelope = {
  interface_version: 'valkama-analytics-api',
  activity: {
    choices: { executors: ['fiction-session'], items: [{ id: item, reference: 'DEMO-4' }] },
    changed_items: 1,
    tunnel_missed: 0,
    tunnel_reads: null as number | null,
    period: { from: at, to: '2031-02-02T10:00:00+00:00' },
    total: counts,
    tools: [{ tool: 'add_note', writes: 3 }],
    rows: [
      {
        ...counts,
        writes: 2,
        unconfirmed_writes: 0,
        session_id: 'fiction-session',
        work_item_id: item,
        reference: 'DEMO-4',
        client: 'MCP',
      },
      {
        ...counts,
        writes: 1,
        tunnel_writes: 0,
        sessions: 0,
        without_usage: 0,
        session_id: null,
        work_item_id: null,
        reference: null,
        client: null,
      },
    ],
    truncated: false,
  },
}
const view: AnalyticsView = {
  ...DEFAULT_VIEW,
  by: MCP_ACTIVITY_SECTION,
  period: 'custom',
  from: '2031-02-01',
  to: '2031-02-02',
  open: true,
}
const mountPanel = (props: Partial<InstanceType<typeof McpActivityPanel>['$props']> = {}) =>
  mount(McpActivityPanel, {
    props: { view, refreshes: 0, readable: true, ...props },
    global: { plugins: [createPinia(), i18n] },
  })
afterEach(() => vi.unstubAllGlobals())

describe('MCP activity', () => {
  it.each(['en', 'ru'] as const)(
    'shows independent counts, unknowns and late coverage in %s',
    async (locale) => {
      i18n.global.locale.value = locale
      let response = structuredClone(envelope)
      response.activity.tools = [
        { tool: 'add_note', writes: 2 },
        { tool: 'move_item', writes: 1 },
      ]
      vi.stubGlobal(
        'fetch',
        vi.fn(async () => Response.json(response)),
      )
      const part = mountPanel()
      try {
        await flushPromises()
        expect(
          part
            .get('dl')
            .findAll('dd')
            .map((row) => row.text()),
        ).toEqual(['3', '1', '1', '1', '1', '0', '1', '0 / 1'])
        const bars = () =>
          part
            .findAll<HTMLElement>('[data-part="tool-writes"]')
            .map((bar) => bar.element.style.inlineSize)
        expect(bars()).toEqual(['100%', '50%'])
        expect(part.text()).toContain(messages[locale].mcpActivity.noSession)
        expect(part.text()).toContain(messages[locale].mcpActivity.noItem)
        expect(part.text()).toContain(messages[locale].mcpActivity.noUsage)
        const [observed, unattributed] = part.findAll('tr.mcp-pair')
        expect(observed.get('[data-activity-field="session"]').text()).toBe('fiction-sessi')
        expect(observed.get('[data-activity-field="item"]').text()).toBe('DEMO-4')
        expect(observed.get('[data-activity-field="client"]').text()).toBe('MCP')
        expect(observed.get('[data-activity-field="last"] time').attributes('datetime')).toBe(at)
        expect(unattributed.get('[data-activity-field="item"]').text()).toBe(
          messages[locale].mcpActivity.noItem,
        )
        const help = part.get('button[aria-controls]')
        const tip = () => document.querySelector('[role="tooltip"]')
        expect(part.text()).not.toContain(messages[locale].mcpActivity.tunnelNote)
        expect(tip()).toBeNull()
        await help.trigger('click')
        expect(tip()?.textContent).toContain(messages[locale].mcpActivity.tunnelNote)
        expect(tip()?.textContent).toContain(messages[locale].mcpActivity.periodNote)
        await help.trigger('click')
        expect(tip()).toBeNull()
        response = structuredClone(envelope)
        response.activity.total.measured_pairs = 1
        response.activity.rows[0].measured_pairs = 1
        response.activity.total.without_usage = 0
        response.activity.rows[0].without_usage = 0
        await part.setProps({ refreshes: 1 })
        await flushPromises()
        expect(
          part
            .get('dl')
            .findAll('dd')
            .map((row) => row.text()),
        ).toEqual(['3', '1', '1', '1', '0', '0', '1', '1 / 1'])
        expect(bars()).toEqual(['100%'])
        expect(part.text()).toContain(messages[locale].mcpActivity.usage)
        response.activity.rows[0].pairs = 2
        response.activity.rows[0].partial_sessions = 1
        response.activity.total.pairs = 2
        response.activity.total.partial_sessions = 1
        await part.setProps({ refreshes: 2 })
        await flushPromises()
        expect(part.get('tbody tr:has(time)').text()).toContain('1 / 2')
      } finally {
        part.unmount()
      }
    },
  )

  it('refuses incompatible filters, cancels a stale query, and reuses the supported scope', async () => {
    i18n.global.locale.value = 'en'
    let resume!: (r: Response) => void
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resume = resolve
          }),
      )
      .mockResolvedValueOnce(Response.json(envelope))
    vi.stubGlobal('fetch', fetch)
    const scoped = { ...view, filters: { work_item: [item, null] } }
    const part = mountPanel({ view: scoped, space: 'MY', projectId: 'demo' })
    try {
      const query = new URL(requestUrl(fetch.mock.calls[0][0]), 'http://localhost').searchParams
      expect(Object.fromEntries(query)).toMatchObject({
        from: '2031-02-01',
        to: '2031-02-03',
        work_item: item,
        none: 'work_item',
        project: 'demo',
        space: 'MY',
      })
      await part.setProps({
        view: { ...scoped, filters: { model: ['fiction-model'], work_item: [item, null] } },
      })
      expect(fetch.mock.calls[0][1]?.signal?.aborted).toBe(true)
      resume(Response.json(envelope))
      await flushPromises()
      expect(fetch).toHaveBeenCalledTimes(1)
      expect(part.find('dl').exists()).toBe(false)
      const clear = part
        .findAll('button')
        .find((button) => button.text() === messages.en.mcpActivity.clear)
      await clear?.trigger('click')
      expect(part.emitted('clear-unsupported')).toHaveLength(1)
      await part.setProps({ view: scoped, readable: false })
      await flushPromises()
      expect(fetch).toHaveBeenCalledTimes(1)
      expect(part.text()).toContain(messages.en.mcpActivity.remote)
      await part.setProps({ readable: true })
      await flushPromises()
      expect(fetch).toHaveBeenCalledTimes(2)
      expect(part.find('dl').exists()).toBe(true)
    } finally {
      part.unmount()
    }
  })

  it('keeps global anonymous reads visible without writes, with minute bounds for the default week', async () => {
    i18n.global.locale.value = 'en'
    let reads: number | null = 4
    const fetch = vi.fn<typeof globalThis.fetch>(async () =>
      Response.json({
        ...envelope,
        activity: {
          ...envelope.activity,
          tunnel_reads: reads,
          tunnel_missed: reads === 0 ? 2 : 0,
          total: {
            pairs: 0,
            measured_pairs: 0,
            partial_sessions: 0,
            writes: 0,
            tunnel_writes: 0,
            unconfirmed_writes: 0,
            sessions: 0,
            without_usage: 0,
            first_at: null,
            last_at: null,
          },
          tools: [],
          rows: [],
        },
      }),
    )
    vi.stubGlobal('fetch', fetch)
    const page = mountPanel({ view: { ...DEFAULT_VIEW, by: MCP_ACTIVITY_SECTION } })
    try {
      await flushPromises()
      const q = new URL(requestUrl(fetch.mock.calls[0][0]), 'http://localhost').searchParams
      expect(q.get('from')).toMatch(/^\d{4}-\d{2}-\d{2}$/u)
      expect(q.get('to')).toMatch(/:00\.000Z$/u)
      expect(page.text()).toContain('Recorded tunnel reads:\u{A0}4')
      expect(page.text()).toContain(messages.en.mcpActivity.emptyDetail)
      reads = 0
      await page.setProps({ refreshes: 1 })
      await flushPromises()
      expect(page.text()).toContain(messages.en.mcpActivity.noReads)
      expect(page.text()).toContain('At least 2 reads')
      expect(page.text()).toContain(messages.en.mcpActivity.readNote)
      reads = 7
      await page.setProps({ projectId: 'demo' })
      await flushPromises()
      expect(page.text()).not.toContain('Recorded tunnel reads')
      reads = null
      await page.setProps({ projectId: null })
      await flushPromises()
      expect(page.text()).not.toContain('Recorded tunnel reads')
    } finally {
      page.unmount()
    }
  })

  it('distinguishes no recorded writes, failed refresh and an unreadable first answer', async () => {
    i18n.global.locale.value = 'en'
    const empty = {
      ...envelope,
      activity: {
        ...envelope.activity,
        total: {
          ...counts,
          pairs: 0,
          measured_pairs: 0,
          partial_sessions: 0,
          writes: 0,
          tunnel_writes: 0,
          unconfirmed_writes: 0,
          sessions: 0,
          without_usage: 0,
          first_at: null,
          last_at: null,
        },
        tools: [],
        rows: [],
      },
    }
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValueOnce(Response.json(empty))
        .mockRejectedValueOnce(new Error('test'))
        .mockResolvedValueOnce(Response.json({})),
    )
    const part = mountPanel()
    try {
      await flushPromises()
      expect(part.text()).toContain(messages.en.mcpActivity.emptyDetail)
      await part.setProps({ refreshes: 1 })
      await flushPromises()
      expect(part.text()).toContain(messages.en.mcpActivity.stale)
      expect(part.text()).toContain(messages.en.mcpActivity.emptyDetail)
      await part.setProps({ space: 'OTHER' })
      await flushPromises()
      expect(part.text()).toContain(messages.en.mcpActivity.failed)
      expect(part.find('dl').exists()).toBe(false)
    } finally {
      part.unmount()
    }
  })

  it.each([
    [
      'ru',
      {
        task: 'По задаче',
        tree: 'С подзадачами',
        chain: 'Вся цепочка',
        whole: 'Вся сессия',
        log: 'Журнал MCP',
      },
    ],
    [
      'en',
      {
        task: 'This task',
        tree: 'Including subtasks',
        chain: 'Whole chain',
        whole: 'Whole session',
        log: 'MCP log',
      },
    ],
  ] as const)(
    'names the scope of each write count in %s',
    async (locale, { task, tree, chain, whole, log }) => {
      i18n.global.locale.value = locale
      const part = mount(McpUsageNote, {
        props: { counts, measured: false, scope: 'item', value: item },
        global: { plugins: [i18n] },
      })
      try {
        expect(part.text()).toContain(task)
        expect(part.get('a').text()).toBe(log)
        expect(part.get('a').attributes('aria-label')).toContain(log)
        const session = 'abcd1234-5678-4000-8000-012345678901'
        await part.setProps({ scope: 'session', value: session })
        expect(part.text()).toContain(whole)
        expect(part.get('a').attributes('aria-label')).toContain('abcd1234-5678')
        const selected = readAddress(
          parsePlatformRoute(part.get('a').attributes('href') ?? '').state,
        )
        expect(selected.filters.executor).toEqual([session])
        expect(selected.filters.work_item).toBeUndefined()
        await part.setProps({ scope: 'tree', value: item })
        expect(part.text()).toContain(tree)
        expect(part.find('a').exists()).toBe(false)
        await part.setProps({ scope: 'chain' })
        expect(part.text()).toContain(chain)
        expect(part.find('a').exists()).toBe(false)
        await part.setProps({
          scope: 'session',
          value: session,
          counts: { ...counts, first_at: null },
        })
        expect(part.text()).toContain(whole)
        expect(part.find('a').exists()).toBe(false)
      } finally {
        part.unmount()
      }
    },
  )

  it('preserves the section in the address, rejects malformed counts and links only bounded card/session activity', () => {
    expect(readAddress(writeAddress(view)).by).toBe('mcp_activity')
    expect(() =>
      validateMcpActivity({
        ...envelope,
        activity: { ...envelope.activity, total: { ...counts, writes: -1 } },
      }),
    ).toThrow()
    expect(() =>
      validateMcpActivity({
        ...envelope,
        activity: { ...envelope.activity, total: { ...counts, tokens: 0 } },
      }),
    ).toThrow()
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
