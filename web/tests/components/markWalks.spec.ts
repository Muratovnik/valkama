/**
 * A ranked chart, a legend and small charts are each one stop for Tab, walked with the arrows
 * (`useMarkWalk`): a mark that acts and one that only shows alike, so the keyboard reaches every
 * mark's hint as the pointer does.
 */
import { nextTick } from 'vue'

import { mount } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'

import { createAppI18n } from '@/shared/i18n/index.ts'
import type { PeriodSeries, RankedRow, RankedWords } from '@/shared/ui/chartGeometry.ts'
import ChartLegend from '@/shared/ui/ChartLegend.vue'
import type { MultiplesWords, SmallMultiple } from '@/shared/ui/multiplesGeometry.ts'
import RankedBars from '@/shared/ui/RankedBars.vue'
import SmallMultiples from '@/shared/ui/SmallMultiples.vue'

const focusedMark = () => (document.activeElement as HTMLElement | null)?.dataset.walk
/** The marks the arrows reach, by their walk keys, and the one of them Tab lands on. */
const marks = (chart: VueWrapper) => chart.findAll('[data-walk]')
const stops = (chart: VueWrapper) =>
  marks(chart)
    .filter((mark) => mark.attributes('tabindex') === '0')
    .map((mark) => mark.attributes('data-walk'))

/** A key on the mark focus stands on, and the move that answers it. */
async function press(key: string) {
  document.activeElement?.dispatchEvent(
    new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }),
  )
  await nextTick()
  await nextTick()
}

const focus = (chart: VueWrapper, key: string) =>
  (chart.get(`[data-walk="${key}"]`).element as HTMLElement).focus()

const rankedWords: RankedWords = { category: 'Project', value: 'Time', empty: 'No time.' }
const rows: RankedRow[] = [
  { key: 'core', label: 'Core', value: 120, valueText: '2 h', actionable: true, slot: 1 },
  { key: 'web', label: 'Web', value: 60, valueText: '1 h', href: '/open/MAIN-1', slot: 2 },
  { key: 'docs', label: 'Docs', value: 30, valueText: '30 min', slot: 3 },
  { key: 'none', label: 'No task', value: 20, valueText: '20 min', kind: 'none' },
]

const mountBars = () =>
  mount(RankedBars, {
    global: { plugins: [createAppI18n('en')] },
    props: { label: 'Time by project', rows, words: rankedWords },
    attachTo: document.body,
  })

describe('ranked bars from the keyboard', () => {
  it('are one stop, the first row, whatever each row does', () => {
    const chart = mountBars()
    expect(marks(chart).map((mark) => mark.attributes('data-walk'))).toEqual([
      'core',
      'web',
      'docs',
      'none',
    ])
    expect(stops(chart)).toEqual(['core'])
    // A row that acts stays its control, out of Tab's order but for the stop.
    expect(chart.get('[data-walk="web"]').element.tagName).toBe('A')
    expect(chart.get('[data-walk="docs"]').element.tagName).toBe('DIV')
  })

  it('walk down and up with either pair of arrows, Home and End, and stop at the ends', async () => {
    const chart = mountBars()
    focus(chart, 'core')
    await press('ArrowDown')
    expect(focusedMark()).toBe('web')
    await press('ArrowRight')
    expect(focusedMark()).toBe('docs')
    await press('End')
    expect(focusedMark()).toBe('none')
    await press('ArrowDown')
    expect(focusedMark(), 'held at the last row').toBe('none')
    await press('Home')
    expect(focusedMark()).toBe('core')
    await press('ArrowUp')
    expect(focusedMark(), 'held at the first row').toBe('core')
  })

  it('keep the stop on the row walked to, or pressed', async () => {
    const chart = mountBars()
    focus(chart, 'core')
    await press('ArrowDown')
    await press('ArrowDown')
    expect(stops(chart)).toEqual(['docs'])
    focus(chart, 'web')
    await nextTick()
    expect(stops(chart)).toEqual(['web'])
  })
})

const series: PeriodSeries[] = [
  { key: 'ci', label: 'ci', slot: 1, href: '/open/MAIN-2' },
  { key: 'work', label: 'work', slot: 2 },
]

describe('a legend from the keyboard', () => {
  it('is one stop over its series and its layers, and skips a key held unseen', async () => {
    const legend = mount(ChartLegend, {
      props: {
        series,
        hatch: 'in progress',
        outline: 'week before',
        change: 'account change',
        unseen: ['outline'],
      },
      attachTo: document.body,
    })
    expect(marks(legend).map((mark) => mark.attributes('data-walk'))).toEqual([
      'series:ci',
      'series:work',
      'mark:change',
    ])
    expect(stops(legend)).toEqual(['series:ci'])
    // The hatch's key says only its name, and is no mark of the walk.
    expect(legend.get('[data-mark="hatch"]').attributes('tabindex')).toBeUndefined()
    focus(legend, 'series:ci')
    await press('ArrowRight')
    expect(focusedMark()).toBe('series:work')
    await press('ArrowDown')
    expect(focusedMark(), 'the unseen outline is not walked to').toBe('mark:change')
  })
})

const multiplesWords: MultiplesWords = {
  category: 'Task',
  empty: 'Nothing.',
  scale: 'Every chart from 0 to',
  total: 'Total',
}
const multiples: SmallMultiple[] = [
  { key: 'a', label: 'Alpha', values: [1, 2, 3], valueText: '6', slot: 1 },
  { key: 'b', label: 'Beta', values: [3, 0, 1], valueText: '4', slot: 2, actionable: true },
  { key: 'none', label: 'No task', values: [1, 0, 0], valueText: '1', kind: 'none' },
]
const periods = [
  { key: 'd1', label: 'May 1' },
  { key: 'd2', label: 'May 2' },
  { key: 'd3', label: 'May 3' },
]

const mountMultiples = (named = true) =>
  mount(SmallMultiples, {
    props: {
      label: 'Time per day',
      multiples,
      words: multiplesWords,
      periods: named ? periods : undefined,
      formatValue: (value: number) => `${value} h`,
    },
    attachTo: document.body,
  })

describe('period labels under the small charts', () => {
  it('keeps the first and last period even when their figures are missing', async () => {
    const chart = mountMultiples()
    const labels = () => chart.findAll('[data-period-label]').map((tick) => tick.text())
    expect(labels()).toEqual(['May 1', 'May 3', 'May 1', 'May 3'])
    const line = { key: 'a', label: 'Alpha', valueText: '2' }
    await chart.setProps({ multiples: [{ ...line, values: [null, 2, null] }] })
    expect(labels()).toEqual(['May 1', 'May 3'])
    await chart.setProps({ multiples: [{ ...line, values: [2] }], periods: periods.slice(0, 1) })
    expect(labels()).toEqual(['May 1'])
    await chart.setProps({ periods: [] })
    expect(labels()).toEqual([])
    await chart.setProps({ periods, multiples: [] })
    expect(labels()).toEqual([])
  })
})

describe('small charts from the keyboard', () => {
  it('are one stop: each chart its name, then its periods, the names apart last', () => {
    const chart = mountMultiples()
    expect(marks(chart).map((mark) => mark.attributes('data-walk'))).toEqual([
      'name:a',
      'period:a:0',
      'period:a:1',
      'period:a:2',
      'name:b',
      'period:b:0',
      'period:b:1',
      'period:b:2',
      'name:none',
    ])
    expect(stops(chart)).toEqual(['name:a'])
    // A period the keyboard reaches is a picture named by its hint, read where it stands.
    const period = chart.get('[data-walk="period:a:1"]')
    expect(period.attributes('role')).toBe('img')
    expect(period.attributes('aria-label')).toContain('May 2')
    expect(period.element.closest('[aria-hidden="true"]')).toBeNull()
  })

  it('go along a chart with → and ←, and to the same place of the next with ↓ and ↑', async () => {
    const chart = mountMultiples()
    focus(chart, 'name:a')
    await press('ArrowRight')
    await press('ArrowRight')
    expect(focusedMark()).toBe('period:a:1')
    await press('ArrowDown')
    expect(focusedMark()).toBe('period:b:1')
    await press('ArrowDown')
    expect(focusedMark(), 'a name apart has its name alone').toBe('name:none')
    await press('ArrowUp')
    expect(focusedMark()).toBe('name:b')
    await press('ArrowLeft')
    expect(focusedMark(), '← goes back over the chart before').toBe('period:a:2')
    await press('End')
    expect(focusedMark()).toBe('name:none')
  })

  it('walk the names alone where the periods are not named, and hide the plot', () => {
    const chart = mountMultiples(false)
    expect(marks(chart).map((mark) => mark.attributes('data-walk'))).toEqual([
      'name:a',
      'name:b',
      'name:none',
    ])
    expect(chart.find('[role="img"]').exists()).toBe(false)
  })
})
