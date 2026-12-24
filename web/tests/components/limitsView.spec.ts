import { createPinia } from 'pinia'

import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import LimitsView from '@/pages/analytics/LimitsView.vue'

import { limitsPageAddress } from '@/shared/api/limitsPage.ts'
import { i18n } from '@/shared/i18n/index.ts'

import { quotaAt } from '../fixtures/quota.ts'

/** The page over one answer of the quota's read, or over a listener that gives none. */
async function limits(answer: object | null, mini = false) {
  vi.stubGlobal(
    'fetch',
    vi.fn<typeof fetch>(async (input) =>
      (input as string).startsWith('/api/analytics/quota') && answer
        ? Response.json({ interface_version: 'valkama-analytics-api', quota: answer })
        : Response.json({ error: { code: 'x', message: 'x' } }, { status: 503 }),
    ),
  )
  const wrapper = mount(LimitsView, {
    props: { mini },
    global: { plugins: [i18n, createPinia()] },
  })
  await flushPromises()
  return wrapper
}

beforeEach(() => {
  i18n.global.locale.value = 'en'
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('LimitsView', () => {
  it('shows every account with each window it reads, and leads to Analytics', async () => {
    const quota = quotaAt(new Date())
    const wrapper = await limits(quota)
    const accounts = wrapper.findAll('[data-account]')
    expect(accounts).toHaveLength(quota.accounts.length)
    const [first] = accounts
    expect(first?.text()).toContain('Work')
    expect(first?.text()).toContain('62% used')
    expect(first?.text()).toContain('Limit runs out')
    expect(first?.text()).toContain('Resets')
    expect(wrapper.text()).toContain('No quota data in the past 7 days.')
    expect(wrapper.text()).not.toContain('Refreshing')
    expect(wrapper.get('a').attributes('href')).toContain('/modules/analytics/global')
  })

  it('keeps the shares and the resets alone in the small window, with nothing to press', async () => {
    const wrapper = await limits(quotaAt(new Date()), true)
    expect(wrapper.text()).toContain('62% used')
    expect(wrapper.text()).toContain('Resets')
    expect(wrapper.text()).not.toContain('Limit runs out')
    expect(wrapper.text()).toMatch(/reading .+\sago/u)
    expect(wrapper.findAll('a, button')).toHaveLength(0)
  })

  it('tells the app its height once the answer is drawn, not while it waits', async () => {
    const limitsHeight = vi.fn<(height: number) => void>()
    vi.stubGlobal('valkamaDesktop', { limitsHeight })
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (
      this: HTMLElement,
    ) {
      return this.querySelectorAll('[data-limit]').length * 10
    })
    const wrapper = await limits(quotaAt(new Date()))
    const drawn = wrapper.findAll('[data-limit]').length * 10
    expect(limitsHeight.mock.calls).toEqual([[drawn]])
  })

  it('says a listener that does not answer, with a way to ask again', async () => {
    const wrapper = await limits(null)
    expect(wrapper.text()).toContain('The quota could not be loaded.')
    expect(wrapper.find('button').exists()).toBe(true)
  })
})

describe('limitsPageAddress', () => {
  it.each([
    ['/limits', 'panel'],
    ['/limits?mini', 'mini'],
    ['/limits/more', null],
    ['/modules/analytics/global', null],
  ])('reads %s as %s', (href, page) => {
    expect(limitsPageAddress(new URL(href, 'http://127.0.0.1:9102'))).toBe(page)
  })
})
