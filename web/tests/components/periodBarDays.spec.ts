/**
 * The reader's own period in a period bar: its segment names its days and a press on it, the first
 * or a later one, opens them in a panel over the page; the arrows, which choose as they walk, open
 * nothing. What is typed reaches the page only once it names a period, as two whole days.
 */
import { defineComponent, h, reactive } from 'vue'

import { mount } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'

import PeriodBar from '@/widgets/period-bar/components/PeriodBar.vue'

import { createAppI18n } from '@/shared/i18n/index.ts'
import { PERIODS } from '@/shared/lib/periodDays.ts'
import type { Period } from '@/shared/lib/periodDays.ts'

import { present } from '../support/present.ts'

const mounted: VueWrapper[] = []
afterEach(() => {
  for (const wrapper of mounted.splice(0)) wrapper.unmount()
  vi.useRealTimers()
})

const WEEK = {
  from: '2031-03-10',
  period: 'week' as Period,
  spanName: null as string | null,
  to: '2031-03-12',
}

interface Days {
  from: string
  to: string
}

/** A page that holds its period and takes what the bar says of it. */
function render(start: Partial<typeof WEEK> = {}) {
  vi.useFakeTimers({ now: new Date(2031, 2, 12, 12), toFake: ['Date'] })
  const view = reactive({ ...WEEK, ...start })
  const said: Days[] = []
  const Host = defineComponent({
    render: () =>
      h('div', [
        h(PeriodBar<Period>, {
          ...view,
          lineRoom: 0,
          onDays: (days: Days) => {
            said.push(days)
            Object.assign(view, days)
          },
          onPeriod: (period: Period) => (view.period = period),
          order: [],
          periods: PERIODS,
          today: '2031-03-12',
        }),
        h('button', { class: 'elsewhere' }, 'Elsewhere'),
      ]),
  })
  const wrapper = mount(Host, {
    attachTo: document.body,
    global: { plugins: [createAppI18n('en')] },
  })
  mounted.push(wrapper)
  const own = () => present(wrapper.findAll('[role="radio"]').at(-1), 'the own period')
  /** The own period's words, their thin and unbroken spaces read as plain ones. */
  const named = () => own().text().replaceAll(/\s/gu, ' ')
  const panel = () => wrapper.find('[role="dialog"]')
  const days = () => panel().findAll<HTMLInputElement>('input[type="date"]')
  const shown = () => days().map((day) => day.element.value)
  return { days, named, own, panel, said, shown, view, wrapper }
}

describe('the days of the reader’s own period', () => {
  it('open in a panel by a press that chooses the period, and by one after it', async () => {
    const { days, named, own, panel, wrapper } = render()
    expect(named()).toBe('Custom')
    await own().trigger('click')
    expect(own().attributes('aria-checked')).toBe('true')
    expect(named()).toBe('Mar 10 – 12')
    expect(panel().attributes('aria-label')).toBe('Days of the period')
    expect(document.activeElement).toBe(days()[0]?.element)

    await own().trigger('click')
    expect(panel().exists()).toBe(false)
    await own().trigger('click')
    expect(panel().exists()).toBe(true)
    await present(days()[1], 'the last day').trigger('keydown', { key: 'Escape' })
    expect(panel().exists()).toBe(false)
    expect(document.activeElement).toBe(own().element)
    expect(wrapper.findAll('[role="radio"]')).toHaveLength(PERIODS.length)
  })

  it('stay shut when an arrow walks onto the period', async () => {
    const { own, panel, view, wrapper } = render({ period: 'weeks4' })
    const chosen = wrapper.get<HTMLElement>('[aria-checked="true"]')
    chosen.element.focus()
    await chosen.trigger('keydown', { key: 'ArrowRight' })
    expect(view.period).toBe('custom')
    expect(document.activeElement).toBe(own().element)
    expect(panel().exists()).toBe(false)
    const hint = own().attributes('aria-describedby') ?? ''
    expect(document.querySelector(`[id="${hint}"]`)?.textContent).toBe('A press opens its days.')
  })

  it('reach the page only as two whole days in their order', async () => {
    const { days, named, own, panel, said, shown } = render({ period: 'custom' })
    await own().trigger('click')
    expect(shown()).toEqual(['2031-03-10', '2031-03-12'])
    const [from, to] = days()
    await present(from, 'the first day').setValue('')
    expect(panel().find('[role="alert"]').exists()).toBe(false)
    await present(from, 'the first day').setValue('2031-03-20')
    expect(panel().get('[role="alert"]').text()).toBe('The last day comes before the first.')
    expect(to?.attributes('aria-invalid')).toBe('true')
    expect(said).toEqual([])
    expect(named()).toBe('Mar 10 – 12')

    await present(to, 'the last day').setValue('2031-03-24')
    expect(said).toEqual([{ from: '2031-03-20', to: '2031-03-24' }])
    expect(panel().find('[role="alert"]').exists()).toBe(false)
    expect(named()).toBe('Mar 20 – 24')
  })

  it('take the place of a span between moments, from the days it touches', async () => {
    const { days, named, own, said, shown } = render({
      from: '2031-03-11T22:00',
      period: 'custom',
      spanName: 'Mar 11, 22:00 – 24:00',
      to: '2031-03-12T00:00',
    })
    expect(named()).toBe('Mar 11, 22:00 – 24:00')
    await own().trigger('click')
    // The span stops as the 12th begins, so the 11th is its last day.
    expect(shown()).toEqual(['2031-03-11', '2031-03-11'])
    await present(days()[0], 'the first day').setValue('2031-03-09')
    expect(said).toEqual([{ from: '2031-03-09', to: '2031-03-11' }])
  })

  it('go away with a press elsewhere and with another period', async () => {
    const { own, panel, view, wrapper } = render({ period: 'custom' })
    await own().trigger('click')
    await wrapper.get('.elsewhere').trigger('pointerdown')
    expect(panel().exists()).toBe(false)

    await own().trigger('click')
    expect(panel().exists()).toBe(true)
    view.period = 'today'
    await wrapper.vm.$nextTick()
    expect(panel().exists()).toBe(false)
  })
})
