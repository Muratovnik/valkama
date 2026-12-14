import { mount } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'

import { orderedWork } from '@/widgets/work-item-views/utils/workOrder.ts'

import WorkItemTiming from '@/entities/work-item/components/WorkItemTiming.vue'

import { createAppI18n } from '@/shared/i18n/index.ts'

import { boardItem } from '../fixtures/board.ts'
import { workItemFixture } from '../fixtures/workItem.ts'
import { count, current, items, list, open, stubHighlights } from '../support/listFind.ts'

const panel = () => document.querySelector('[data-popup-surface][role="tooltip"]')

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
      global: { plugins: [createAppI18n('ru')] },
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

  it('opens the exact date only on the card and releases it when the card goes away', async () => {
    const line = mount(WorkItemTiming, {
      props: { timing: oldest.timing, standalone: true },
      global: { plugins: [createAppI18n('en')] },
    })
    try {
      const age = line.get('button')
      expect(age.attributes('aria-label')).toContain('Last activity')
      await age.trigger('click')
      expect(panel()?.textContent).toContain('2026')
      await line.setProps({ standalone: false })
      expect(panel()).toBeNull()
      expect(line.find('button').exists()).toBe(false)
    } finally {
      line.unmount()
    }
  })

  it('pins the same panel on press, without repeating the state on the trigger', async () => {
    const line = mount(WorkItemTiming, {
      props: { timing: oldest.timing, standalone: true },
      attachTo: document.body,
      global: { plugins: [createAppI18n('en')] },
    })
    try {
      const button = line.get('button')
      expect(button.text()).not.toContain('In state')
      await button.trigger('pointerenter', { pointerType: 'mouse' })
      const preview = panel()
      expect(preview?.textContent).toContain('Last activity')
      expect(preview?.textContent).toContain('In state for')
      await button.trigger('click')
      expect(panel()).toBe(preview)
      expect(button.attributes('aria-expanded')).toBe('true')
      await line.setProps({ timing: derived.timing })
      expect(preview?.querySelectorAll('time')).toHaveLength(1)
      await button.trigger('keydown', { key: 'Escape' })
      expect(button.attributes('aria-expanded')).toBe('false')
      expect(document.activeElement).toBe(button.element)
      await button.trigger('click')
      expect(button.attributes('aria-expanded')).toBe('true')
    } finally {
      line.unmount()
    }
  })

  it('keeps the activity detail when a board tile combines two identical timestamps', async () => {
    const line = mount(WorkItemTiming, {
      props: { compact: true, timing: oldest.timing },
      global: { plugins: [createAppI18n('en')] },
    })
    const last = oldest.timing.last_activity_at
    const hint = line.get('time[data-tooltip]').attributes('data-tooltip')
    expect(hint).toContain('2026')
    expect(line.findAll('time')).toHaveLength(2)
    await line.setProps({ timing: { state_since: last, last_activity_at: last } })
    expect(line.findAll('time')).toHaveLength(1)
    expect(line.get('time').text()).toContain('In state for')
    expect(line.get('time').attributes('data-tooltip')).toBe(hint)
    await line.setProps({ compact: false })
    expect(line.findAll('time')).toHaveLength(2)
    line.unmount()
  })

  it('finds and highlights the visible last activity in time-in-state order', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2027-01-02T10:00:00Z'))
    stubHighlights()
    const row = boardItem(5, 'backlog', {
      timing: { state_since: '2027-01-01T10:00:00Z', last_activity_at: '2027-01-02T09:53:00Z' },
    })
    const wrapper = await list('en', [...items, row])
    try {
      await wrapper.setProps({ sort: { key: 'waiting', descending: true } })
      await open(wrapper, '7 min ago')
      expect(count()).toBe('1 of 1')
      expect(current()).toEqual([{ row: row.reference, text: '7\u{A0}min\u{A0}ago' }])
      await wrapper.setProps({ sort: { key: 'updated', descending: true } })
      expect(current()).toEqual([])
    } finally {
      wrapper.unmount()
      vi.unstubAllGlobals()
      vi.useRealTimers()
    }
  })
})
