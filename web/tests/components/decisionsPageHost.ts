/**
 * The Agent decisions page mounted for its component specs against a double of the server's summary
 * (`decisionsDouble`), at one moment of the clock, with what it wrote and opened kept in order.
 */
import { defineComponent, h, ref } from 'vue'
import { createI18n } from 'vue-i18n'

import { mount } from '@vue/test-utils'
import { afterEach, beforeEach, vi } from 'vitest'

import DecisionsView from '@/pages/decisions/DecisionsView.vue'

import type { Decision } from '@/shared/api/decisionsApi.ts'
import type { PlatformRoute } from '@/shared/api/platformRoute.ts'
import { historyEventRoute } from '@/shared/api/turnResultApi.ts'
import { messages, pluralRules } from '@/shared/i18n/index.ts'
import { provideReferenceLinks } from '@/shared/lib/referenceLinks.ts'

import type { decisionsDouble } from '../support/decisionsDouble.ts'
import { serveDecisions } from './decisionsServer.ts'

/** A Wednesday afternoon in the browser's own time, the moment every read is asked at. */
export const NOW = new Date(2030, 2, 6, 15, 0, 0)
/** An hour before it, where the newest decision of a fixture stands. */
export const NEWEST = new Date(2030, 2, 6, 14, 0, 0)

type Double = ReturnType<typeof decisionsDouble>

/** The references a plain press opened, in order. */
export const opened: string[] = []
export const went: PlatformRoute[] = []
/** The addresses the page wrote, in order. */
export const addresses: Record<string, string>[] = []

/**
 * The page in `locale` under a shell of its own: the address the page writes is the route state
 * it is given next, and a reference opens by being kept in `opened`. It starts on every decision,
 * which the cases about reading are of, unless `address` gives the whole address.
 */
export function mountPage(
  double: Double,
  scope: { projectId?: string | null; space?: string | null } = { space: 'MAIN' },
  options: {
    address?: Record<string, string>
    fail?: number
    locale?: 'en' | 'ru'
    state?: Record<string, string>
    before?: (offset: string | null) => Promise<void>
  } = {},
) {
  serveDecisions(double, options.fail, options.before)
  const i18n = createI18n({
    legacy: false,
    locale: options.locale ?? 'en',
    fallbackLocale: 'en',
    messages,
    pluralRules,
  })
  const Shell = defineComponent({
    setup() {
      const state = ref<Record<string, string>>(
        options.address ?? { group: 'all', ...options.state },
      )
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
          onState: (next: Record<string, string>) => {
            state.value = next
            addresses.push(next)
          },
        })
    },
  })
  return mount(Shell, { global: { plugins: [i18n] }, attachTo: document.body })
}

export type Page = ReturnType<typeof mountPage>
export const rows = (page: Page) => page.findAll('tbody tr[data-event]')
/** Holds the clock at `NOW` for each case and forgets what the last one opened and wrote. */
export function decisionsClock() {
  beforeEach(() => {
    vi.useFakeTimers({ now: NOW, toFake: ['Date', 'setTimeout', 'clearTimeout'] })
  })

  afterEach(() => {
    went.length = 0
    addresses.length = 0
    vi.unstubAllGlobals()
    vi.useRealTimers()
    opened.length = 0
  })
}
