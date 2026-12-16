/**
 * The chain's history one action away: folded until asked, opened and closed from
 * one button that says so, and with no history to draw, the pace alone with nothing
 * to fold.
 */
import { createI18n } from 'vue-i18n'

import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'

import ChainDetails from '@/widgets/work-item-inspector/components/ChainDetails.vue'

import { messages, pluralRules } from '@/shared/i18n/index.ts'

import { corners } from '../support/stepDrawing.ts'

const SERIES = [
  { day: '2026-10-01', created: 3, closed: 0, total: 3, closed_total: 0 },
  { day: '2026-10-05', created: 1, closed: 2, total: 4, closed_total: 2 },
]

function details(series: readonly (typeof SERIES)[number][], open = false) {
  const wrapper = mount(ChainDetails, {
    props: {
      open,
      'pace': 'Last 7 days: +4 added, −2 done',
      series,
      'onUpdate:open': (next: boolean) => wrapper.setProps({ open: next }),
    },
    global: { plugins: [createI18n({ legacy: false, locale: 'en', messages, pluralRules })] },
  })
  return wrapper
}

describe('a chain’s details', () => {
  it('stands folded, and one press shows the pace and the chart', async () => {
    const wrapper = details(SERIES)
    const toggle = wrapper.get('button')
    expect(toggle.text()).toBe('Chart and pace')
    expect(toggle.attributes('aria-expanded')).toBe('false')
    // Nothing drawn, so nothing named as drawn.
    expect(toggle.attributes('aria-controls')).toBeUndefined()
    expect(wrapper.find('.chain-pace').exists()).toBe(false)
    expect(wrapper.find('.chain-chart').exists()).toBe(false)

    await toggle.trigger('click')
    expect(toggle.attributes('aria-expanded')).toBe('true')
    expect(wrapper.get('.chain-pace').text()).toBe('Last 7 days: +4 added, −2 done')
    const body = wrapper.get('.chain-details-body')
    expect(toggle.attributes('aria-controls')).toBe(body.attributes('id'))
    expect(wrapper.get('.chain-chart').attributes('aria-label')).toContain('4 now')

    await toggle.trigger('click')
    expect(toggle.attributes('aria-expanded')).toBe('false')
    expect(wrapper.find('.chain-chart').exists()).toBe(false)
  })

  it('holds what its host says is open', () => {
    const wrapper = details(SERIES, true)
    expect(wrapper.find('.chain-chart').exists()).toBe(true)
  })

  it('folds nothing where one day is no history to draw', () => {
    const wrapper = details(SERIES.slice(0, 1))
    expect(wrapper.find('button').exists()).toBe(false)
    expect(wrapper.find('.chain-chart').exists()).toBe(false)
    expect(wrapper.get('.chain-pace').text()).toBe('Last 7 days: +4 added, −2 done')
  })
})

/** A path's corners as shares of the drawing, across and down, a corner drawn twice once. */
function shares(d: string, viewBox: string) {
  const [width = 1, height = 1] = viewBox.split(' ').slice(2).map(Number)
  const found = corners(d.replace(/\s*Z$/u, '')).map(([x, y]) => [
    Math.round((x / width) * 1000) / 1000,
    Math.round((y / height) * 1000) / 1000,
  ])
  return found.filter((at, index) => String(at) !== String(found[index - 1]))
}

describe('a chain’s chart', () => {
  // 2 in scope on the 1st, 4 by the 3rd with 1 closed, all 4 closed by the 4th: three days, so
  // the 3rd stands two thirds across. The top is the most the scope held, 4.
  const series = [
    { day: '2026-10-01', created: 2, closed: 0, total: 2, closed_total: 0 },
    { day: '2026-10-03', created: 2, closed: 1, total: 4, closed_total: 1 },
    { day: '2026-10-04', created: 0, closed: 3, total: 4, closed_total: 4 },
  ]

  it('draws the scope and what is closed of it as steps, each held until the next change', () => {
    const wrapper = details(series, true)
    const box = wrapper.get('.chain-svg').attributes('viewBox') ?? ''
    const path = (selector: string) => shares(wrapper.get(selector).attributes('d') ?? '', box)
    expect(path('.line-total')).toEqual([
      [0, 0.5],
      [0.667, 0.5],
      [0.667, 0],
      [1, 0],
    ])
    expect(path('.line-closed')).toEqual([
      [0, 1],
      [0.667, 1],
      [0.667, 0.75],
      [1, 0.75],
      [1, 0],
    ])
    // The open work between them: along the scope, down to what is closed at the end, and back.
    expect(path('.chain-gap')).toEqual([
      [0, 0.5],
      [0.667, 0.5],
      [0.667, 0],
      [1, 0],
      [1, 0.75],
      [0.667, 0.75],
      [0.667, 1],
      [0, 1],
    ])
  })
})
