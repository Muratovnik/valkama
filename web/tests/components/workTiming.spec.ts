import { mount } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { orderedWork } from '@/widgets/work-item-views/utils/workOrder.ts'

import WorkItemTiming from '@/entities/work-item/components/WorkItemTiming.vue'

import { createAppI18n } from '@/shared/i18n/index.ts'

import { boardItem } from '../fixtures/board.ts'
import { workItemFixture } from '../fixtures/workItem.ts'
import { count, current, items, list, open, stubHighlights } from '../support/listFind.ts'

const panel = () => document.querySelector('[data-popup-surface][role="tooltip"]')

describe('waiting in a state', () => {
  afterEach(() => {
    vi.useRealTimers()
  })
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
      orderedWork(rows, { key: 'waiting', descending }, () => '', { locale: 'en' }).map(
        (item) => item.number,
      )
    expect(numbers(false)).toEqual([2, 1, 3])
    expect(numbers(true)).toEqual([1, 2, 3])
  })
  it('shows activity as the primary time and preserves state entry in its detail', async () => {
    const line = mount(WorkItemTiming, {
      props: { timing: oldest.timing },
      global: { plugins: [createAppI18n('ru')] },
    })
    expect(line.findAll('time').map((time) => time.attributes('datetime'))).toEqual([
      oldest.timing.last_activity_at,
    ])
    await line.get('button').trigger('click')
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain('В состоянии')
    await line.setProps({ timing: derived.timing })
    expect(line.findAll('time')).toHaveLength(1)
    expect(line.get('button').attributes('aria-label')).toContain('Последнее событие')
    expect(line.text()).not.toContain('Последнее событие')
    line.unmount()
  })

  it.each(['en', 'ru'] as const)(
    'reserves both exact dates for the card panel (%s)',
    async (locale) => {
      vi.useFakeTimers({ now: new Date('2026-06-01T10:00:00Z'), toFake: ['Date'] })
      const i18n = createAppI18n(locale)
      const [activityDate, stateDate] =
        locale === 'en' ? ['Apr 04, ', 'Mar 08, '] : ['04 апр., ', '08 мар., ']
      const line = mount(WorkItemTiming, {
        props: { timing: oldest.timing },
        global: { plugins: [i18n] },
      })
      try {
        await line.get('button').trigger('click')
        const reading = document.querySelector('[role="dialog"]')
        expect(reading?.textContent).toMatch(/In state for|В состоянии/)
        expect(reading?.textContent).not.toContain(activityDate)
        expect(reading?.textContent).not.toContain(stateDate)
        expect(line.findAll('time')).toHaveLength(1)
        await line.setProps({ standalone: true })
        await line.get('button').trigger('click')
        expect(panel()?.textContent).toContain(activityDate)
        expect(panel()?.textContent).toContain(stateDate)
        expect(panel()?.querySelectorAll('time')).toHaveLength(2)
        await line.setProps({ timing: derived.timing })
        expect(panel()?.textContent).not.toContain(stateDate)
        expect(panel()?.querySelectorAll('time')).toHaveLength(1)
      } finally {
        line.unmount()
      }
    },
  )

  it('opens the exact date only on the card and releases it when the card goes away', async () => {
    const line = mount(WorkItemTiming, {
      props: { timing: oldest.timing, standalone: true },
      global: { plugins: [createAppI18n('en')] },
    })
    try {
      const age = line.get('button')
      expect(age.attributes('aria-label')).toContain('Last activity')
      await age.trigger('click')
      expect(panel()?.textContent).toMatch(/Last activity at Apr 04, /u)
      await line.setProps({ standalone: false })
      expect(panel()).toBeNull()
      expect(line.get('button').attributes('aria-expanded')).toBe('false')
    } finally {
      line.unmount()
    }
  })

  it.each([
    ['en', 'Last activity in MAIN-7 ', 'Last activity in MAIN-7 at Apr 04, '],
    ['ru', 'Последнее событие в MAIN-7 ', 'Последнее событие в MAIN-7 — 04 апр., '],
  ] as const)('names the task a goal was last moved by (%s)', async (locale, short, exact) => {
    const timing = { ...derived.timing, last_activity_of: 'MAIN-7' }
    const line = mount(WorkItemTiming, {
      props: { timing },
      global: { plugins: [createAppI18n(locale)] },
    })
    expect(line.get('button').attributes('aria-label')).toBe(short + line.get('time').text())
    await line.setProps({ standalone: true })
    await line.get('button').trigger('click')
    expect(panel()?.textContent).toContain(exact)
    // Moved by itself, it names nobody.
    await line.setProps({ timing: { ...timing, last_activity_of: null } })
    expect(panel()?.textContent).not.toContain('MAIN-7')
    line.unmount()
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

  it('keeps one primary time on a tile whether the two timestamps agree or differ', async () => {
    const line = mount(WorkItemTiming, {
      props: { timing: oldest.timing },
      global: { plugins: [createAppI18n('en')] },
    })
    expect(line.findAll('time')).toHaveLength(1)
    expect(line.get('time').attributes('datetime')).toBe(oldest.timing.last_activity_at)
    const last = oldest.timing.last_activity_at
    await line.setProps({ timing: { state_since: last, last_activity_at: last } })
    expect(line.findAll('time')).toHaveLength(1)
    expect(line.get('button').attributes('aria-label')).toBe(
      `Last activity ${line.get('time').text()}`,
    )
    expect(line.find('button svg').exists()).toBe(true)
    await line.setProps({ timing: oldest.timing, stateFirst: true })
    expect(line.findAll('time')).toHaveLength(1)
    expect(line.get('time').text()).toContain('In state for')
    expect(line.get('time').attributes('datetime')).toBe(oldest.timing.state_since)
    await line.get('button').trigger('click')
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain('Last activity')
    line.unmount()
  })

  it('updates activity on a link and resets both clocks on a move while reading', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2027-01-14T10:00:00Z'))
    const entered = '2026-11-13T10:00:00Z'
    const line = mount(WorkItemTiming, {
      props: { timing: { state_since: entered, last_activity_at: '2027-01-10T10:00:00Z' } },
      global: { plugins: [createAppI18n('en')] },
    })
    try {
      await line.get('button').trigger('click')
      const reading = () =>
        document.querySelector('[role="dialog"]')?.textContent?.replaceAll(/\s+/gu, ' ')
      expect(line.get('button').text().replaceAll(/\s+/gu, ' ')).toBe('4 d ago')
      expect(reading()).toBe('Last activity 4 d ago In state for 62 d')
      const linked = '2027-01-14T10:00:00Z'
      await line.setProps({ timing: { state_since: entered, last_activity_at: linked } })
      expect(reading()).toContain('Last activity just now In state for 62 d')
      const moved = '2027-01-14T11:00:00Z'
      vi.setSystemTime(new Date(moved))
      await line.setProps({ timing: { state_since: moved, last_activity_at: moved } })
      expect(reading()).toContain('Last activity just now In state for <1 min')
    } finally {
      line.unmount()
      vi.useRealTimers()
    }
  })

  it('finds the visible state duration in time-in-state order', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2027-01-02T10:00:00Z'))
    stubHighlights()
    const row = boardItem(5, 'backlog', {
      timing: { state_since: '2027-01-01T10:00:00Z', last_activity_at: '2027-01-02T09:53:00Z' },
    })
    const wrapper = await list('en', [...items, row])
    try {
      await wrapper.setProps({ sort: { key: 'waiting', descending: true } })
      await open(wrapper, 'In state for 1 d')
      expect(count()).toBe('1 of 1')
      expect(current()).toEqual([{ row: row.reference, text: 'In state for 1\u{A0}d' }])
      await wrapper.setProps({ sort: { key: 'updated', descending: true } })
      expect(current()).toEqual([])
    } finally {
      wrapper.unmount()
      vi.unstubAllGlobals()
      vi.useRealTimers()
    }
  })
})
