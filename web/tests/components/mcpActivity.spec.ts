import { createPinia } from 'pinia'

import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'

import McpActivityPanel from '@/pages/analytics/components/McpActivityPanel.vue'

import {
  DEFAULT_VIEW,
  MCP_ACTIVITY_SECTION,
  readAddress,
  writeAddress,
} from '@/shared/api/analyticsAddress.ts'
import type { AnalyticsView } from '@/shared/api/analyticsAddress.ts'
import { validateMcpActivity } from '@/shared/api/analyticsMcpApi.ts'
import { i18n, messages } from '@/shared/i18n/index.ts'

import { at, counts, item } from '../fixtures/mcpActivity.ts'
import { requestUrl } from '../support/request.ts'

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
          // Writes, sessions and changed tasks; then what is above zero of the marks and gaps.
        ).toEqual(['3', '1', '1', '1', '1', '1', '0 / 1'])
        const bars = () =>
          part
            .findAll<HTMLElement>('.ranked-bar')
            .map((bar) => bar.element.style.inlineSize)
        expect(bars()).toEqual(['100%', '50%'])
        expect(part.text()).toContain(messages[locale].mcpActivity.noSession)
        expect(part.text()).toContain(messages[locale].mcpActivity.noItem)
        expect(part.text()).toContain(messages[locale].mcpActivity.noUsage)
        const [observed, unattributed] = part.findAll('tr.mcp-pair')
        // The double knows no session: the start of its id tells it from another unknown one.
        expect(observed.get('[data-activity-field="session"]').text()).toBe(
          `${messages[locale].session.plain} · fiction-`,
        )
        expect(observed.get('[data-activity-field="item"]').text()).toBe('DEMO-4')
        expect(observed.get('[data-activity-field="client"]').text()).toBe('MCP')
        expect(observed.get('[data-activity-field="last"] time').attributes('datetime')).toBe(at)
        expect(unattributed.get('[data-activity-field="item"]').text()).toBe(
          messages[locale].mcpActivity.noItem,
        )
        const help = part.get(`button[aria-label="${messages[locale].analytics.about.label}"]`)
        const tip = () => document.querySelector('[role="tooltip"]')
        expect(part.text()).not.toContain(messages[locale].mcpActivity.tunnelNote)
        expect(tip()).toBeNull()
        expect(help.attributes('aria-controls')).toBeUndefined()
        await help.trigger('click')
        expect(help.attributes('aria-controls')).toBe(tip()?.id)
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
        ).toEqual(['3', '1', '1', '1', '1'])
        expect(bars()).toEqual(['100%'])
        // Every pair measured: a column that would say so on each row does not stand.
        expect(part.find('[data-activity-field="coverage"]').exists()).toBe(false)
        response.activity.rows[0].pairs = 2
        response.activity.rows[0].partial_sessions = 1
        response.activity.total.pairs = 2
        response.activity.total.partial_sessions = 1
        await part.setProps({ refreshes: 2 })
        await flushPromises()
        expect(part.get('tbody tr:has(time) [data-activity-field="coverage"]').text()).toBe('1 / 2')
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
      const activity = fetch.mock.calls.filter(
        ([url]) => !requestUrl(url).startsWith('/api/planning/sessions'),
      )
      expect(activity).toHaveLength(2)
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
      const said = () => page.findAll('[data-note="reads"]').map((note) => note.text())
      expect(said()).toEqual(['Tunnel reads: 4'])
      expect(page.text()).toContain(messages.en.mcpActivity.emptyDetail)
      reads = 0
      await page.setProps({ refreshes: 1 })
      await flushPromises()
      expect(said()).toEqual(['At least 2 reads could not be recorded.'])
      reads = 7
      await page.setProps({ projectId: 'demo' })
      await flushPromises()
      expect(said()).toEqual([])
      reads = null
      await page.setProps({ projectId: null })
      await flushPromises()
      expect(said()).toEqual([])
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

  it('preserves the section in the address and rejects malformed counts', () => {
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
  })
})
