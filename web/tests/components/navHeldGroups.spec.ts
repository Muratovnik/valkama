/**
 * The module destinations stay above the independent queue before and after the
 * queue's first frame. At a narrow width, the same labelled destinations open
 * from the top bar.
 */
import { createPinia, setActivePinia } from 'pinia'
import { createI18n } from 'vue-i18n'

import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import AppNav from '@/widgets/app-nav/components/AppNav.vue'

import { planningTargetRoute } from '@/shared/api/planningTarget.ts'
import { OFFLINE_MODULE_FALLBACK } from '@/shared/api/platformModules.ts'
import { messages, pluralRules } from '@/shared/i18n/index.ts'
import { useLiveWorkStore } from '@/shared/stores/liveWorkStore.ts'

import { busyFrame, liveFrame, liveSession } from '../support/liveFrame.ts'

const SCOPE = '123e4567-e89b-42d3-a456-426614174000'

function target(place: { key: string; reference: string | null }) {
  if (place.reference === null) return null
  return planningTargetRoute({
    space_ref: { data_scope_id: SCOPE, space_key: place.key },
    reference: place.reference,
    writable: true,
  })
}

function mountRail(connection: 'connecting' | 'live' | 'reconnecting') {
  return mount(AppNav, {
    attachTo: document.body,
    props: {
      active: 'planning',
      connection,
      liveTarget: target,
      modules: OFFLINE_MODULE_FALLBACK,
    },
    global: {
      plugins: [createI18n({ legacy: false, locale: 'en', messages, pluralRules })],
    },
  })
}

const modulesBeforeQueue = (wrapper: ReturnType<typeof mountRail>) => {
  const queue = wrapper.get('button[aria-controls][aria-expanded]').element
  const modules = wrapper.findAll('nav button').filter((item) => item.text() === 'Analytics')
  expect(modules).toHaveLength(1)
  const [analytics] = modules
  if (!analytics) throw new Error('No Analytics destination')
  return analytics.element.compareDocumentPosition(queue) & Node.DOCUMENT_POSITION_FOLLOWING
}

beforeEach(() => {
  setActivePinia(createPinia())
  localStorage.clear()
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('destinations and the separate live queue', () => {
  it('keeps destinations above the queue before and after the first frame', async () => {
    const wrapper = mountRail('connecting')
    expect(modulesBeforeQueue(wrapper)).toBeTruthy()
    useLiveWorkStore().accept(busyFrame())
    await flushPromises()
    expect(modulesBeforeQueue(wrapper)).toBeTruthy()
    wrapper.unmount()
  })

  it('leaves navigation available when the queue loses its connection', async () => {
    const wrapper = mountRail('connecting')
    await wrapper.setProps({ connection: 'reconnecting' })
    expect(modulesBeforeQueue(wrapper)).toBeTruthy()
    wrapper.unmount()
  })

  it('leaves navigation available with the queue folded', () => {
    localStorage.setItem('valkama-nav-open', JSON.stringify({ work: false }))
    const wrapper = mountRail('connecting')
    expect(modulesBeforeQueue(wrapper)).toBeTruthy()
    wrapper.unmount()
  })

  it('distinguishes unnamed sessions from the same folder without using their age', async () => {
    const wrapper = mountRail('live')
    useLiveWorkStore().accept(
      liveFrame(
        [],
        [
          liveSession('00000000-0000-4000-8000-000000000845', { title: null, folder: 'Atlas' }),
          liveSession('00000000-0000-4000-8000-000000000846', {
            title: null,
            folder: 'Atlas',
            asks: true,
          }),
        ],
      ),
    )
    await flushPromises()
    const labels = wrapper.findAll('.nav-row-link').map((row) => row.attributes('aria-label'))
    expect(labels).toHaveLength(2)
    expect(labels[0]).toContain('00000846 · Atlas')
    expect(labels[0]).toContain('needs input')
    expect(labels[0]).toContain('a request interrupted the turn')
    expect(labels[1]).toContain('00000845 · Atlas')
    expect(labels[1]).not.toContain('needs input')
    wrapper.unmount()
  })

  it('shows a labelled menu on a phone and closes it when a destination is chosen', async () => {
    vi.stubGlobal('innerWidth', 390)
    const wrapper = mountRail('connecting')
    expect(wrapper.get('[data-navigation]').attributes('data-navigation')).toBe('top')
    const menu = wrapper.get('button[aria-label="Product areas"]')
    expect(menu.text()).toBe('Sections')
    await menu.trigger('click')
    await flushPromises()
    const analytics = [...document.querySelectorAll<HTMLButtonElement>('nav button')].find(
      (item) => item.textContent?.trim() === 'Analytics',
    )
    expect(analytics).toBeDefined()
    analytics?.click()
    await flushPromises()
    expect(wrapper.emitted('navigate')).toEqual([['analytics']])
    expect(menu.attributes('aria-expanded')).toBe('false')
    wrapper.unmount()
  })
})
