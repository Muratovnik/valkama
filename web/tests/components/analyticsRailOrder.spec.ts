/** Moving sections changes only their order, including across scopes and revisits. */
import { flushPromises } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { serveUsage } from '../fixtures/analytics.ts'
import { mountAnalytics, stubAnalyticsReads } from '../support/analyticsReads.ts'

const orderKey = 'valkama-analytics-section-order'

beforeEach(() => {
  localStorage.removeItem(orderKey)
  stubAnalyticsReads((query) => serveUsage([], query))
})

afterEach(() => {
  vi.unstubAllGlobals()
  localStorage.removeItem(orderKey)
})

async function chooseMove(page: Awaited<ReturnType<typeof mountAnalytics>>, action: string) {
  await page.get('button[aria-label="Move Overview"]').trigger('click')
  await flushPromises()
  const entries = Array.from(document.querySelectorAll<HTMLElement>('[role="menuitem"]'))
  expect(entries.map((entry) => entry.textContent?.trim())).toContain(action)
  entries.find((entry) => entry.textContent?.trim() === action)?.click()
  await flushPromises()
}

describe('section order', () => {
  it('keeps the hidden project dimension in place when first reordering inside a project', async () => {
    const page = await mountAnalytics()
    const order = () =>
      page.findAll('[data-section]').map((entry) => entry.attributes('data-section'))
    try {
      const original = order()
      expect(original).toContain('project')
      await page.setProps({ projectId: 'rover' })
      expect(order()).not.toContain('project')
      await chooseMove(page, 'Move down')
      await page.setProps({ projectId: null })
      expect(order()).toEqual(['token_kind', 'overview', ...original.slice(2)])
    } finally {
      page.unmount()
    }
  })

  it('moves the focused section by its keys, and opens its menu from the section itself', async () => {
    const page = await mountAnalytics()
    const order = () =>
      page.findAll('[data-section]').map((entry) => entry.attributes('data-section'))
    const overview = page.get<HTMLButtonElement>('[data-section="overview"]')
    try {
      const original = order()
      expect(overview.attributes('aria-keyshortcuts')).toBe('Alt+Shift+ArrowUp Alt+Shift+ArrowDown')
      expect(page.get('button[aria-label="Move Overview"]').attributes('tabindex')).toBe('-1')
      overview.element.focus()
      await overview.trigger('keydown', { key: 'ArrowDown', altKey: true, shiftKey: true })
      await flushPromises()
      expect(order().slice(0, 2)).toEqual(['token_kind', 'overview'])
      expect(document.activeElement).toBe(overview.element)
      await overview.trigger('contextmenu', { button: -1 })
      await flushPromises()
      const reset = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].at(-1)
      expect(reset?.textContent?.trim()).toBe('Restore default order')
      reset?.click()
      await flushPromises()
      expect(order()).toEqual(original)
    } finally {
      page.unmount()
    }
  })

  it('moves a section without navigating and restores the order when reopened', async () => {
    const page = await mountAnalytics()
    try {
      await chooseMove(page, 'Move down')
      await flushPromises()
      expect(page.get('.analytics-rail [role="status"]').text()).toMatch(/Overview, position 2 of/u)
      const first = page.findAll('[data-section]').slice(0, 2)
      expect(first.map((entry) => entry.attributes('data-section'))).toEqual([
        'token_kind',
        'overview',
      ])
      expect(first[1].attributes('aria-current')).toBe('page')
    } finally {
      page.unmount()
    }
    const reopened = await mountAnalytics()
    try {
      expect(reopened.findAll('[data-section]')[0].attributes('data-section')).toBe('token_kind')
      await chooseMove(reopened, 'Restore default order')
      expect(reopened.get('[data-section]').attributes('data-section')).toBe('overview')
    } finally {
      reopened.unmount()
    }
  })
})
