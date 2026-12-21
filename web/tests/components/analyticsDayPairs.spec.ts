import { flushPromises, mount } from '@vue/test-utils'
import { expect, it, vi } from 'vitest'

import SpendingDays from '@/pages/analytics/components/SpendingDays.vue'

import PeriodColumns from '@/shared/ui/PeriodColumns.vue'

import { serveUsage, task } from '../fixtures/analytics.ts'
import { analyticsI18n, stubAnalyticsReads } from '../support/analyticsReads.ts'
import { showView } from '../support/chartViews.ts'

it('compares the overlapping hours without cutting the four-week total', async () => {
  const hour = 3_600_000
  const start = Date.UTC(2031, 3, 1)
  const hours = 656
  const world = Array.from({ length: hours * 2 }, (_, index) => ({
    at: new Date(start + (index - hours) * hour),
    group: { work_item: task(1, 'One') },
    spend: { seconds: 3600 },
  }))
  const period = (first: number) =>
    serveUsage(
      world,
      new URLSearchParams({
        from: new Date(first).toISOString(),
        to: new Date(first + hours * hour).toISOString(),
        group_by: 'work_item',
      }),
    ).usage
  const usage = period(start)
  const before = period(start - hours * hour).series
  const days = mount(SpendingDays, {
    props: {
      usage,
      by: 'work_item',
      measure: 'time',
      accounts: 'loading',
      readAt: new Date(start + hours * hour),
    },
    global: { plugins: [analyticsI18n('en')] },
  })
  const columns = () => days.getComponent(PeriodColumns).props('columns')
  try {
    const { asked } = stubAnalyticsReads((query) => serveUsage(world, query))
    await days.setProps({ before, filters: {} })
    await flushPromises()
    expect(asked).toHaveLength(2)
    expect(columns()).toHaveLength(28)
    for (const index of [0, 27]) {
      expect(columns()[index]?.before).toBe(8)
      expect(Object.values(columns()[index]?.values ?? {})).toEqual([8])
    }
    expect(usage.total.agent_seconds).toBe(656 * 3600)
    expect(columns()[0]?.notes?.join(' ')).toContain('16:00:00')
    expect(columns()[27]?.notes?.join(' ')).toContain('08:00:00')
    await showView(days, '.spending-days', 'Table')
    expect(days.text()).toContain('Only matching hours · 16:00:00–00:00:00')
    await showView(days, '.spending-days', 'Chart')
    stubAnalyticsReads(() => ({ status: 500 }))
    await days.setProps({ filters: { model: ['other'] } })
    await flushPromises()
    expect(columns()[0]?.before).toBeUndefined()
    expect(columns()[0]?.notes?.join(' ').replaceAll(/\s/gu, ' ')).toContain(
      'No comparison · Current 1 d · Previous 8 h',
    )
  } finally {
    days.unmount()
    vi.unstubAllGlobals()
  }
})
