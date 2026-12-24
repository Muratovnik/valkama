/**
 * The Analytics page counts each opening once, and each showing of its section of the context
 * composition, and a count that cannot be written costs the person nothing: no error, no wait,
 * no unhandled rejection.
 */
import { createI18n } from 'vue-i18n'

import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import AppModuleStage from '@/app/components/AppModuleStage.vue'

import AnalyticsView from '@/pages/analytics/AnalyticsView.vue'

import { DEFAULT_VIEW, writeAddress } from '@/shared/api/analyticsAddress.ts'
import type { AnalyticsDetail } from '@/shared/api/analyticsAddress.ts'
import { reportAnalyticsUse } from '@/shared/api/analyticsUses.ts'
import { messages, pluralRules } from '@/shared/i18n/index.ts'

import { usageAnswer } from '../fixtures/analytics.ts'
import { reportContext } from '../fixtures/analyticsModule.ts'

const USES = '/api/analytics/uses'
const GLOBAL = { kind: 'global' as const }
const PROJECT = {
  kind: 'space' as const,
  space_ref: { data_scope_id: '123e4567-e89b-42d3-a456-426614174000', space_key: 'MAIN' },
  project_ref: { project_id: 'sample' },
}

function i18n() {
  return createI18n({ legacy: false, locale: 'en', fallbackLocale: 'en', messages, pluralRules })
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status })
}

/** A period that spent nothing: the page's own read, answered so that only a count can fail. */
const nothingSpent = () =>
  usageAnswer({ first: new Date(2026, 10, 9), days: 1, groupBy: ['work_item'], stretches: [] })

/** The server: grants a session, answers the page's read, and answers a count as `count` says. */
function serve(count: () => Promise<Response> = async () => json({ use: {} })) {
  const reports: unknown[] = []
  vi.stubGlobal(
    'fetch',
    vi.fn<typeof fetch>(async (input, init) => {
      if (input === '/api/security/bootstrap') return json({ session_token: 'x'.repeat(64) })
      if (input === USES && init?.method === 'POST') {
        reports.push(JSON.parse(init.body as string))
        return count()
      }
      return typeof input === 'string' && input.startsWith('/api/analytics/usage')
        ? json(nothingSpent())
        : new Response('{}', { status: 404 })
    }),
  )
  return reports
}

/** Every rejection nobody handled while the test ran. */
function unhandled() {
  const seen: unknown[] = []
  const listener = (reason: unknown) => seen.push(reason)
  process.on('unhandledRejection', listener)
  afterEach(() => {
    process.off('unhandledRejection', listener)
  })
  return seen
}

/** Whether the browser says it is driven, which this test environment's does by default. */
function driven(value: boolean) {
  Object.defineProperty(navigator, 'webdriver', { configurable: true, get: () => value })
}

beforeEach(() => driven(false))

afterEach(() => {
  Reflect.deleteProperty(navigator, 'webdriver')
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  vi.useRealTimers()
})

describe('an opening of the Analytics page', () => {
  it('is reported once per navigation, not per render or refetch', async () => {
    vi.spyOn(Date.prototype, 'getTimezoneOffset').mockReturnValue(-180)
    const reports = serve()
    const stage = mount(AppModuleStage, {
      props: {
        activeModule: 'analytics',
        context: reportContext,
        locale: 'en',
        moduleTitle: 'Analytics',
        primaryWriteScopeId: null,
        questionAsked: false,
        route: { module_id: 'analytics', scope: GLOBAL },
        scope: GLOBAL,
        stateBytes: 2048,
      },
      global: { plugins: [i18n()] },
    })
    await vi.dynamicImportSettled()
    await flushPromises()
    expect(stage.find('.analytics-page').exists()).toBe(true)
    // Three hours ahead of UTC, whatever zone the test runs in: the sign is the caller's.
    expect(reports).toEqual([{ kind: 'page_open', utc_offset: 180 }])

    // Moving between scopes of the page redraws it and is no new opening.
    await stage.setProps({ route: { module_id: 'analytics', scope: PROJECT }, scope: PROJECT })
    await stage.setProps({ locale: 'ru' })
    await flushPromises()
    expect(reports).toHaveLength(1)
  })

  it('reports again only when the page is opened again', async () => {
    const reports = serve()
    const page = mount(AnalyticsView, { global: { plugins: [i18n()] } })
    await flushPromises()
    // Another view of the page, read again, is the same opening.
    await page.setProps({ routeState: { by: 'model' } })
    await page.setProps({ routeState: undefined })
    await flushPromises()
    expect(reports).toHaveLength(1)

    page.unmount()
    mount(AnalyticsView, { global: { plugins: [i18n()] } })
    await flushPromises()
    expect(reports.map((report) => (report as { kind: string }).kind)).toEqual([
      'page_open',
      'page_open',
    ])
  })

  it('counts the context composition each time its section is shown, and no other section', async () => {
    const reports = serve()
    const kinds = () => reports.map((report) => (report as { kind: string }).kind)
    const page = mount(AnalyticsView, { global: { plugins: [i18n()] } })
    await flushPromises()
    await page.setProps({ routeState: { by: 'pauses' } })
    await page.setProps({ routeState: { by: 'model' } })
    await flushPromises()
    expect(kinds()).toEqual(['page_open'])

    await page.setProps({ routeState: { by: 'context_composition' } })
    await flushPromises()
    expect(kinds()).toEqual(['page_open', 'context_open'])
    // Read again in place, the section is the same opening; shown again, a new one.
    await page.setProps({ routeState: { by: 'context_composition', period: 'today' } })
    await page.setProps({ routeState: { by: 'model' } })
    await page.setProps({ routeState: { by: 'context_composition' } })
    await flushPromises()
    expect(kinds()).toEqual(['page_open', 'context_open', 'context_open'])
  })
})

/** The page's props that stand its side panel on `detail`. */
function at(detail: AnalyticsDetail | null) {
  return { routeState: writeAddress({ ...DEFAULT_VIEW, detail }) }
}

function task(value: string | null): AnalyticsDetail {
  return { kind: 'value', by: 'work_item', value }
}

describe('a task’s side panel', () => {
  it('is counted each time it opens on a task, once however long it stays', async () => {
    const reports = serve()
    const panels = () =>
      reports.filter((report) => (report as { kind: string }).kind === 'panel_open').length
    const page = mount(AnalyticsView, { global: { plugins: [i18n()] } })
    const show = async (props: Record<string, unknown>) => {
      await page.setProps(props)
      await flushPromises()
    }
    // A model's panel and work with no task hold no card.
    await show(at({ kind: 'value', by: 'model', value: 'sample-model' }))
    await show(at(task(null)))
    expect(panels()).toBe(0)

    await show(at(task('first')))
    expect(panels()).toBe(1)
    // A card over the page closes the panel under it, and it comes back the same opening.
    await show({ covered: true })
    await show({ covered: false })
    expect(panels()).toBe(1)

    await show(at(task('second')))
    expect(panels()).toBe(2)
    await show(at(null))
    await show(at(task('second')))
    expect(panels()).toBe(3)
  })
})

describe('an automated browser', () => {
  it.each([
    [true, []],
    [false, ['page_open', 'context_open']],
  ])('with `navigator.webdriver` %s counts %j', async (value, counted) => {
    driven(value)
    const reports = serve()
    const page = mount(AnalyticsView, { global: { plugins: [i18n()] } })
    await page.setProps({ routeState: { by: 'context_composition' } })
    await flushPromises()
    expect(reports.map((report) => (report as { kind: string }).kind)).toEqual(counted)
  })
})

describe('a report that cannot be written', () => {
  const rejections = unhandled()

  it.each([
    ['the network fails', () => Promise.reject(new TypeError('Failed to fetch'))],
    ['the server fails', async () => json({ error: { code: 'request_failed' } }, 500)],
    ['the server refuses it', async () => json({ error: { code: 'invalid_request' } }, 400)],
  ])('is dropped without a word when %s', async (_name, count) => {
    const reports = serve(count)
    const page = mount(AnalyticsView, { global: { plugins: [i18n()] } })
    await flushPromises()
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(reports).toHaveLength(1)
    expect(page.find('.analytics-page').exists()).toBe(true)
    expect(page.find('[role="alert"]').exists()).toBe(false)
    expect(rejections).toEqual([])
  })

  it('is dropped when even the session cannot be had', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>(() => Promise.reject(new TypeError('Failed to fetch'))),
    )
    expect(reportAnalyticsUse('task_open')).toBeUndefined()
    await flushPromises()
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(rejections).toEqual([])
  })

  it('never makes the page wait for its answer', async () => {
    const reports = serve(() => new Promise<Response>(() => {}))
    const page = mount(AnalyticsView, { global: { plugins: [i18n()] } })
    await flushPromises()
    expect(reports).toHaveLength(1)
    expect(page.get('.data-empty').text()).toContain('Nothing was spent in this period')
  })
})
