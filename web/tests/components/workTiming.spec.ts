import { createI18n } from 'vue-i18n'

import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'

import { orderedWork } from '@/widgets/work-item-views/utils/workOrder.ts'

import WorkItemTiming from '@/entities/work-item/components/WorkItemTiming.vue'

import { i18n, messages } from '@/shared/i18n/index.ts'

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
  it('shows activity alone on a tile and keeps the entry time available when sorting by waiting', async () => {
    const line = mount(WorkItemTiming, {
      props: { timing: oldest.timing },
      global: { plugins: [createI18n({ legacy: false, locale: 'ru', messages })] },
    })
    expect(line.findAll('time').map((time) => time.attributes('datetime'))).toEqual([
      oldest.timing.last_activity_at,
    ])
    expect(line.text()).not.toContain('В состоянии')
    expect(line.get('time').attributes('aria-label')).toContain('Последнее событие')
    await line.setProps({ waiting: true })
    expect(line.get('time').attributes('datetime')).toBe(oldest.timing.state_since)
    expect(line.text()).toContain('В состоянии')
    await line.setProps({ timing: derived.timing })
    expect(line.findAll('time')).toHaveLength(1)
    expect(line.get('time').attributes('datetime')).toBe(oldest.timing.last_activity_at)
    line.unmount()
  })
  it('pins the same panel on press, without repeating the state on the trigger', async () => {
    const line = mount(WorkItemTiming, {
      props: { timing: oldest.timing, details: true },
      attachTo: document.body,
      global: { plugins: [i18n] },
    })
    try {
      const button = line.get('button')
      expect(button.text()).not.toContain('In state')
      await button.trigger('pointerenter', { pointerType: 'mouse' })
      const panel = document.querySelector('[role="tooltip"]')
      expect(panel?.textContent).toContain('Last activity')
      expect(panel?.textContent).toContain('In state for')
      await button.trigger('click')
      expect(document.querySelector('[role="tooltip"]')).toBe(panel)
      expect(button.attributes('aria-expanded')).toBe('true')
      await line.setProps({ timing: derived.timing })
      expect(panel?.querySelectorAll('time')).toHaveLength(1)
      await button.trigger('keydown', { key: 'Escape' })
      expect(button.attributes('aria-expanded')).toBe('false')
      expect(document.activeElement).toBe(button.element)
      await button.trigger('click')
      expect(button.attributes('aria-expanded')).toBe('true')
    } finally {
      line.unmount()
    }
  })
})
