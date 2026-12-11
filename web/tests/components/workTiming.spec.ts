import { createI18n } from 'vue-i18n'

import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'

import { orderedWork } from '@/widgets/work-item-views/utils/workOrder.ts'

import WorkItemTiming from '@/entities/work-item/components/WorkItemTiming.vue'

import { messages } from '@/shared/i18n/index.ts'

import { workItemFixture } from '../fixtures/workItem.ts'

describe('waiting in a state', () => {
  const oldest = {
    ...workItemFixture('Oldest', 1),
    number: 2,
    comment_count: 0,
    timing: { state_since: '2026-03-08T11:00:00Z', last_activity_at: '2026-04-04T10:00:00Z' },
  }
  const newer = {
    ...oldest,
    number: 1,
    timing: { ...oldest.timing, state_since: '2026-04-01T10:00:00Z' },
  }
  const derived = { ...oldest, number: 3, timing: { ...oldest.timing, state_since: null } }
  it('orders by state entry independently of activity, leaving cards without an entry last in both directions', () => {
    const rows = [derived, newer, oldest]
    const numbers = (descending: boolean) =>
      orderedWork(rows, { key: 'waiting', descending }, () => '').map((item) => item.number)
    expect(numbers(false)).toEqual([2, 1, 3])
    expect(numbers(true)).toEqual([1, 2, 3])
  })
  it('presents the two confirmed timestamps separately and hides the absent entry for a derived state', async () => {
    const line = mount(WorkItemTiming, {
      props: { timing: oldest.timing },
      global: { plugins: [createI18n({ legacy: false, locale: 'ru', messages })] },
    })
    expect(line.findAll('time').map((time) => time.attributes('datetime'))).toEqual([
      oldest.timing.state_since,
      oldest.timing.last_activity_at,
    ])
    await line.setProps({ timing: derived.timing })
    expect(line.findAll('time')).toHaveLength(1)
    expect(line.text()).toContain('Последнее событие')
    line.unmount()
  })
})
