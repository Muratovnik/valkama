/**
 * The Analytics page against a stand-in for its read: every query it asks is kept, and each is
 * answered by the test's own function, a status, or not at all until the test lets it go. The
 * quota read and the pauses read are each answered by a function of their own where the test gives
 * one, and refused where it does not, as a page with no such read stands. The context
 * composition's read is answered from the test's answer to the same query with a made-up store's
 * (`contextServed`), held or refused as that answer is, and kept apart from the page's reads.
 */

import { flushPromises, mount } from '@vue/test-utils'
import { vi } from 'vitest'

import AnalyticsView from '@/pages/analytics/AnalyticsView.vue'

import { createAppI18n } from '@/shared/i18n/index.ts'

import { asksContext, contextServed } from '../fixtures/contextSection.ts'

/**
 * A read kept waiting: what it asked, the signal it was asked with, and how the test answers it —
 * a body, or a status.
 */
interface HeldRead {
  query: URLSearchParams
  signal: AbortSignal | null
  release: (answer: unknown) => void
}

function respond(given: unknown) {
  if (given && typeof given === 'object' && 'status' in given && typeof given.status === 'number') {
    const body = 'body' in given ? given.body : {}
    return new Response(JSON.stringify(body), { status: given.status })
  }
  return new Response(JSON.stringify(given), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  })
}

/**
 * `answer` gives a body, `{ status }` for a refusal, `{ status, body }` for an answer of
 * another status, or `'hold'` to keep the read waiting;
 * `quota`, the quota read's body, `{ status }` or `'hold'`, its query kept in `quotaAsked`; `pauses`, the
 * pauses read's body, `{ status }` or `'hold'`, its query kept in `pausesAsked`. A context read's
 * query is kept in `contextAsked`.
 */
export function stubAnalyticsReads(
  answer: (query: URLSearchParams) => unknown,
  quota?: (query: URLSearchParams) => unknown,
  pauses?: (query: URLSearchParams) => unknown,
) {
  const asked: URLSearchParams[] = []
  const quotaAsked: URLSearchParams[] = []
  const pausesAsked: URLSearchParams[] = []
  const contextAsked: URLSearchParams[] = []
  const held: HeldRead[] = []
  const answered = (query: URLSearchParams, given: unknown, signal: AbortSignal | null = null) =>
    given === 'hold'
      ? new Promise<Response>((resolve) =>
          held.push({ query, release: (later) => resolve(respond(later)), signal }),
        )
      : respond(given)
  vi.stubGlobal(
    'fetch',
    vi.fn<typeof fetch>(async (input, init) => {
      const url = new URL(input as string, 'http://127.0.0.1')
      if (url.pathname === '/api/analytics/quota' && quota) {
        quotaAsked.push(url.searchParams)
        return answered(url.searchParams, quota(url.searchParams), init?.signal ?? null)
      }
      if (url.pathname === '/api/analytics/pauses' && pauses) {
        pausesAsked.push(url.searchParams)
        return answered(url.searchParams, pauses(url.searchParams), init?.signal ?? null)
      }
      if (url.pathname !== '/api/analytics/usage') return new Response('{}', { status: 404 })
      const query = url.searchParams
      if (asksContext(query)) {
        contextAsked.push(query)
        const given = answer(query)
        const plain = given !== 'hold' && !(given && typeof given === 'object' && 'status' in given)
        return answered(query, plain ? contextServed(given) : given)
      }
      asked.push(query)
      return answered(query, answer(query))
    }),
  )
  /** The reads by what they were grouped by: the page's own, and each filter's values. */
  const grouped = (dimension: string) =>
    asked.filter((query) => query.get('group_by') === dimension)
  return { asked, contextAsked, grouped, held, pausesAsked, quotaAsked }
}

export function analyticsI18n(locale: 'en' | 'ru' = 'en') {
  return createAppI18n(locale)
}

export async function mountAnalytics(
  props: InstanceType<typeof AnalyticsView>['$props'] = {},
  locale: 'en' | 'ru' = 'en',
) {
  const page = mount(AnalyticsView, {
    props,
    attachTo: document.body,
    global: { plugins: [analyticsI18n(locale)] },
  })
  await flushPromises()
  return page
}
