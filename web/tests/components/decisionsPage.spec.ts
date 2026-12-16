import { defineComponent, effectScope, h, ref, watch } from 'vue'
/**
 * The Agent decisions page against a double of the server's summary (`decisionsDouble`). The
 * oracle is the page's contract in DESIGN.md: the scope is the context bar's, the point and the
 * period narrow the read, a long period is read in pages of 200 and drawn whole in one table, an
 * empty period says so, a first read that fails is the shared error panel with its retry, and a
 * row's card is a link to the card.
 */
import { createI18n } from 'vue-i18n'

import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { useDecisionsRead } from '@/pages/decisions/composables/useDecisionsRead.ts'
import DecisionsView from '@/pages/decisions/DecisionsView.vue'

import type { Decision } from '@/shared/api/decisionsApi.ts'
import { parsePlatformRoute } from '@/shared/api/platformRoute.ts'
import type { PlatformRoute } from '@/shared/api/platformRoute.ts'
import { historyEventRoute } from '@/shared/api/turnResultApi.ts'
import { messages, pluralRules } from '@/shared/i18n/index.ts'
import { provideReferenceLinks } from '@/shared/lib/referenceLinks.ts'
import ChoiceSelect from '@/shared/ui/ChoiceSelect.vue'
import SegmentedControl from '@/shared/ui/SegmentedControl.vue'

import { deferred } from '../fixtures/workItem.ts'
import { decisionsBack, decisionsDouble } from '../support/decisionsDouble.ts'
import { checkReportRefresh } from './reportRefresh.ts'

/** A Wednesday afternoon in the browser's own time, the moment every read is asked at. */
const NOW = new Date(2030, 2, 6, 15, 0, 0)
/** An hour before it, where the newest decision of a fixture stands. */
const NEWEST = new Date(2030, 2, 6, 14, 0, 0)

type Double = ReturnType<typeof decisionsDouble>

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status })
}

/** The server: the double's summary, failed for the first `fail` reads. */
function serve(double: Double, fail = 0, before?: (offset: string | null) => Promise<void>) {
  let failed = 0
  vi.stubGlobal(
    'fetch',
    vi.fn<typeof fetch>(async (input) => {
      const url = new URL(input as string, 'http://valkama.test')
      if (url.pathname === '/api/security/bootstrap') return json({ session_token: 'x'.repeat(64) })
      if (url.pathname !== '/api/planning/decisions') return json({}, 404)
      if (failed < fail) {
        failed += 1
        return json({ error: { code: 'unavailable', message: 'busy' } }, 503)
      }
      await before?.(url.searchParams.get('offset'))
      return json(double.read(url.searchParams))
    }),
  )
}

/** The references a plain press opened, in order. */
const opened: string[] = []
const went: PlatformRoute[] = []

/**
 * The page in `locale` under a shell of its own: the address the page writes is the route state
 * it is given next, and a reference opens by being kept in `opened`.
 */
function mountPage(
  double: Double,
  scope: { projectId?: string | null; space?: string | null } = { space: 'MAIN' },
  options: {
    fail?: number
    locale?: 'en' | 'ru'
    state?: Record<string, string>
    before?: (offset: string | null) => Promise<void>
  } = {},
) {
  serve(double, options.fail, options.before)
  const i18n = createI18n({
    legacy: false,
    locale: options.locale ?? 'en',
    fallbackLocale: 'en',
    messages,
    pluralRules,
  })
  const Shell = defineComponent({
    setup() {
      const state = ref<Record<string, string>>(options.state ?? {})
      provideReferenceLinks((reference) => ({
        title: reference.value,
        href: `/open/${reference.value}`,
        open: () => opened.push(reference.value),
      }))
      return () =>
        h(DecisionsView, {
          ...scope,
          eventRoute: (decision: Decision): PlatformRoute => {
            const space_ref = {
              data_scope_id: '00000000-0000-4000-8000-000000000033',
              space_key: decision.item.space,
            }
            const event = historyEventRoute(
              { reference: decision.item.reference, space_ref, writable: true },
              decision.event_id,
            )
            return { ...event, module_id: 'decisions', state: { ...state.value, ...event.state } }
          },
          routeState: state.value,
          onGo: (next: PlatformRoute) => went.push(next),
          onState: (next: Record<string, string>) => (state.value = next),
        })
    },
  })
  return mount(Shell, { global: { plugins: [i18n] }, attachTo: document.body })
}

type Page = ReturnType<typeof mountPage>
const rows = (page: Page) => page.findAll('tbody tr[data-event]')
const events = (page: Page) => rows(page).map((row) => row.attributes('data-event'))

/** Chooses a point, or every point, in the bar's filter. */
async function choosePoint(page: Page, value: string) {
  page.getComponent(ChoiceSelect).vm.$emit('update:modelValue', value)
  await flushPromises()
}

/** One decision at `at`, on the card `MAIN-<event>`. */
function decisionAt(at: Date, event: number): Decision {
  const [one] = decisionsBack(1, at)
  return { ...one, event_id: event, item: { ...one.item, reference: `MAIN-${event}` } }
}

beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ['Date', 'setTimeout', 'clearTimeout'] })
})

afterEach(() => {
  went.length = 0
  vi.unstubAllGlobals()
  vi.useRealTimers()
  opened.length = 0
})

describe('the Agent decisions page', () => {
  it('copies confirmed ids separately from historical labels and never guesses from names', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    vi.stubGlobal('navigator', { clipboard: { writeText } })
    const full = `research-session-${'7'.repeat(50)}`
    const page = mountPage(
      decisionsDouble([
        {
          ...decisionAt(NEWEST, 3),
          session: 'claude (session abcdef0123456789)',
          session_id: full,
        },
        { ...decisionAt(NEWEST, 2), session: 'claude (session 12345678)' },
        { ...decisionAt(NEWEST, 1), session: 'reviewer' },
      ]),
    )
    await flushPromises()
    const exact = page.get('[data-event="3"] .session-copy')
    const visible = page.get('[data-event="2"] .session-copy')
    expect(page.find('[data-event="1"] .session-copy').exists()).toBe(false)
    expect(exact.attributes('aria-label')).toBe('Copy session ID')
    await exact.trigger('click')
    expect(writeText).toHaveBeenLastCalledWith(full)
    expect(visible.attributes('aria-label')).toBe('Copy visible ID')
    await visible.trigger('click')
    expect(writeText).toHaveBeenLastCalledWith('12345678')
    expect(opened).toEqual([])
  })

  it('reads the context bar’s space and project, newest first, and counts the decisions', async () => {
    const double = decisionsDouble(decisionsBack(50, NEWEST))
    const page = mountPage(double, { space: 'MAIN', projectId: 'alpha' })
    await flushPromises()

    const [asked] = double.asked
    expect(asked.get('space')).toBe('MAIN')
    expect(asked.get('project')).toBe('alpha')
    expect(asked.getAll('point')).toEqual([])
    expect(events(page)).toEqual(Array.from({ length: 50 }, (_, index) => String(50 - index)))
    expect(page.text()).toContain('50 decisions')
  })

  it('asks every space and no project where the context bar stands at the top', async () => {
    const double = decisionsDouble(decisionsBack(3, NEWEST))
    const page = mountPage(double, { space: null, projectId: null })
    await flushPromises()

    expect(rows(page)).toHaveLength(3)
    expect(double.asked[0].has('space')).toBe(false)
    expect(double.asked[0].has('project')).toBe(false)
  })

  it('narrows the read to the point chosen, and back to every point', async () => {
    const double = decisionsDouble(decisionsBack(50, NEWEST))
    const page = mountPage(double)
    await flushPromises()

    await choosePoint(page, 'goal_close')
    expect(double.asked.at(-1)?.getAll('point')).toEqual(['goal_close'])
    // Fifty decisions with the ten points in turn: five of them closed a goal.
    expect(rows(page)).toHaveLength(5)
    expect(rows(page).every((row) => row.text().includes('Goal closed'))).toBe(true)

    await choosePoint(page, 'all')
    expect(double.asked.at(-1)?.getAll('point')).toEqual([])
    expect(rows(page)).toHaveLength(50)
  })

  it('narrows the read to the period chosen, from its first moment to now', async () => {
    // Today's decision, and one on the Sunday before this week's Monday.
    const double = decisionsDouble([
      decisionAt(new Date(2030, 2, 6, 9, 0), 2),
      decisionAt(new Date(2030, 2, 3, 9, 0), 1),
    ])
    const page = mountPage(double)
    await flushPromises()

    const [week] = double.asked
    expect(Date.parse(week.get('from') ?? '')).toBe(new Date(2030, 2, 4).getTime())
    expect(Date.parse(week.get('to') ?? '')).toBe(NOW.getTime())
    expect(events(page)).toEqual(['2'])

    page.getComponent(SegmentedControl).vm.$emit('update:modelValue', 'weeks4')
    await flushPromises()
    const weeks = double.asked.at(-1)
    expect(Date.parse(weeks?.get('from') ?? '')).toBe(new Date(2030, 1, 7).getTime())
    expect(events(page)).toEqual(['2', '1'])
  })

  it('reads a custom period’s days whole, from the first one’s midnight to the last one’s end', async () => {
    const double = decisionsDouble(decisionsBack(3, NEWEST))
    mountPage(double, undefined, {
      state: { period: 'custom', from: '2030-03-01', to: '2030-03-02' },
    })
    await flushPromises()

    const [asked] = double.asked
    expect(Date.parse(asked.get('from') ?? '')).toBe(new Date(2030, 2, 1).getTime())
    expect(Date.parse(asked.get('to') ?? '')).toBe(new Date(2030, 2, 2, 23, 59, 59).getTime())
  })

  it('starts a custom range at the displayed partial week', async () => {
    const double = decisionsDouble([
      decisionAt(new Date(2030, 2, 6, 9), 2),
      decisionAt(new Date(2030, 2, 3, 9), 1),
    ])
    const page = mountPage(double)
    await flushPromises()
    expect(events(page)).toEqual(['2'])
    page.getComponent(SegmentedControl).vm.$emit('update:modelValue', 'custom')
    await flushPromises()
    const asked = double.asked.at(-1)
    expect(Date.parse(asked?.get('from') ?? '')).toBe(new Date(2030, 2, 4).getTime())
    expect(Date.parse(asked?.get('to') ?? '')).toBe(new Date(2030, 2, 6, 23, 59, 59).getTime())
    expect(events(page)).toEqual(['2'])
  })

  it('reads a long period page by page of 200 and draws its thousand decisions in one table', async () => {
    const double = decisionsDouble(decisionsBack(1000, NEWEST))
    const page = mountPage(double, undefined, { state: { period: 'weeks4' } })
    await flushPromises()

    expect(double.asked.map((query) => [query.get('limit'), query.get('offset')])).toEqual([
      ['200', '0'],
      ['200', '200'],
      ['200', '400'],
      ['200', '600'],
      ['200', '800'],
    ])
    expect(rows(page)).toHaveLength(1000)
    expect(new Set(events(page)).size).toBe(1000)
    expect(page.text()).toContain('1000 decisions')
  })

  it('keeps the first page stable while later batches arrive and recovers every completed batch', async () => {
    const double = decisionsDouble(decisionsBack(520, NEWEST))
    const last = deferred<void>()
    const page = mountPage(double, undefined, {
      state: { period: 'weeks4' },
      before: (offset) => (offset === '400' ? last.promise : Promise.resolve()),
    })
    await flushPromises()
    expect(rows(page)).toHaveLength(200)
    expect(page.get('.decisions-table-count').text()).toContain('400')
    const first = rows(page)[0].element
    last.reject(new Error('offline'))
    await flushPromises()
    expect(rows(page)).toHaveLength(400)
    expect(rows(page)[0].element).toBe(first)
    expect(page.text()).toContain('Could not refresh.')
  })

  it('keeps already validated rows when the next page lands and publishes the last page once', async () => {
    serve(decisionsDouble(decisionsBack(401, NEWEST)))
    const scope = effectScope()
    const snapshots: { items: Decision[]; received: number }[] = []
    try {
      scope.run(() => {
        const { state } = useDecisionsRead({
          query: () => ({ from: null, to: null, space: 'MAIN', project: null, points: [] }),
          view: () => 'MAIN',
        })
        watch(
          state,
          (value) => {
            if (value.status === 'ready') snapshots.push(value.payload)
          },
          { flush: 'sync' },
        )
      })
      await flushPromises()
      expect(snapshots.map(({ received }) => received)).toEqual([200, 400, 401])
      expect(snapshots.map(({ items }) => items.length)).toEqual([200, 200, 401])
      expect(snapshots[1].items).toBe(snapshots[0].items)
      expect(snapshots[2].items[0]).toBe(snapshots[0].items[0])
    } finally {
      scope.stop()
    }
  })

  it('restarts a shifted page once so the newest decision and its neighbours appear exactly once', async () => {
    const log = decisionsBack(201, NEWEST)
    const double = decisionsDouble(log)
    const read = double.read
    double.read = (query) => {
      const current = read(query)
      if (double.asked.length === 1) log.unshift(decisionAt(NOW, 202))
      return current
    }
    const page = mountPage(double)
    await flushPromises()
    expect(double.asked.map((query) => query.get('offset'))).toEqual(['0', '200', '0', '200'])
    expect(events(page)).toEqual(Array.from({ length: 202 }, (_, index) => String(202 - index)))
  })

  it('keeps a unique first page if a repeat still overlaps at the same total', async () => {
    const double = decisionsDouble(decisionsBack(201, NEWEST))
    const read = double.read
    double.read = (query) => {
      const current = read(query)
      if (query.get('offset') === '200') current.items = [decisionAt(NEWEST, 2)]
      return current
    }
    const page = mountPage(double)
    await flushPromises()
    expect(double.asked).toHaveLength(4)
    expect(events(page)).toEqual(Array.from({ length: 200 }, (_, index) => String(201 - index)))
    expect(page.text()).toContain('Could not refresh.')
  })

  it('says an empty period in the page’s words, in Russian too', async () => {
    const english = mountPage(decisionsDouble([]))
    await flushPromises()
    expect(english.text()).toContain('No decisions match these filters')
    expect(english.find('table').exists()).toBe(false)
    english.unmount()

    const russian = mountPage(decisionsDouble([]), undefined, { locale: 'ru' })
    await flushPromises()
    expect(russian.text()).toContain('По этим условиям решений нет')
  })

  it('stops reporting a read in progress after page two fails and keeps the first page', async () => {
    const double = decisionsDouble(decisionsBack(240, NEWEST))
    const read = double.read
    double.read = (query) => {
      if (query.get('offset') === '200') throw new Error('second page unavailable')
      return read(query)
    }
    const page = mountPage(double)
    await flushPromises()
    expect(rows(page)).toHaveLength(200)
    expect(page.get('.decisions-table-count').text()).toContain('The newest 200 of 240 are shown.')
    expect(page.text()).toContain('Could not refresh.')
  })

  it('joins a pending Decisions refresh and allows retry after failure', async () => {
    const page = mountPage(decisionsDouble(decisionsBack(3, NEWEST)))
    await flushPromises()
    await checkReportRefresh(page, page.getComponent(DecisionsView).vm.refresh, () => {
      expect(rows(page)).toHaveLength(3)
    })
  })

  it('reports a failed refresh to the shell while keeping the complete last answer', async () => {
    const double = decisionsDouble(decisionsBack(240, NEWEST))
    const read = double.read
    const page = mountPage(double)
    await flushPromises()
    expect(rows(page)).toHaveLength(240)

    double.read = (query) => {
      if (query.get('offset') === '200') throw new Error('second page unavailable')
      return read(query)
    }
    const report = page.getComponent(DecisionsView)
    expect(await report.vm.refresh()).toBe(false)
    expect(rows(page)).toHaveLength(240)
    expect(page.text()).toContain('Could not refresh.')

    double.read = read
    expect(await report.vm.refresh()).toBe(true)
    expect(rows(page)).toHaveLength(240)
  })

  it('never serves the old decisions under a new point after a failed read', async () => {
    const double = decisionsDouble(decisionsBack(30, NEWEST))
    const page = mountPage(double)
    await flushPromises()
    expect(rows(page)).toHaveLength(30)
    const read = double.read
    double.read = () => {
      throw new Error('point unavailable')
    }
    await choosePoint(page, 'goal_close')
    expect(rows(page)).toHaveLength(0)
    double.read = read
    await page.get('.platform-state-retry').trigger('click')
    await flushPromises()
    expect(rows(page)).toHaveLength(3)
  })

  it('shows a first read that failed in the shared error panel, and the decisions once retried', async () => {
    const page = mountPage(decisionsDouble(decisionsBack(4, NEWEST)), undefined, { fail: 1 })
    await flushPromises()

    const panel = page.get('.platform-state-panel')
    expect(panel.attributes('role')).toBe('alert')
    expect(panel.text()).toContain('Could not read the decisions.')
    expect(page.find('table').exists()).toBe(false)

    await page.get('.platform-state-retry').trigger('click')
    await flushPromises()
    expect(rows(page)).toHaveLength(4)
  })

  it('names the overview and the exact event separately', async () => {
    const page = mountPage(decisionsDouble(decisionsBack(2, NEWEST)))
    await flushPromises()

    const row = rows(page)[0]
    const link = row.get('a[aria-label="Open card MAIN-1"]')
    expect(link.attributes('href')).toBe('/open/MAIN-1')
    await link.trigger('click', { button: 0 })
    expect(opened).toEqual(['MAIN-1'])
    const event = row.get('a[aria-label^="Open the decision event for MAIN-1"]')
    const url = new URL(event.attributes('href') ?? '', 'http://valkama.test')
    const address = parsePlatformRoute(url)
    expect(address).toMatchObject({
      module_id: 'decisions',
      state: { history_event: 'MAIN-1:2' },
    })
    await event.trigger('click', { button: 0, ctrlKey: true })
    expect(went).toHaveLength(0)
    await event.trigger('click', { button: 0 })
    expect(went).toEqual([address])
    expect(opened).toEqual(['MAIN-1'])
    vi.stubGlobal('valkamaDesktop', {})
    await link.trigger('auxclick', { button: 1 })
    await event.trigger('auxclick', { button: 1 })
    expect(opened).toEqual(['MAIN-1', 'MAIN-1'])
    expect(went).toEqual([address, address])
  })
})
