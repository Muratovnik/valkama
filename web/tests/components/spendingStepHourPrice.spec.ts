/**
 * The hour price in a step's hint on the period chart. The oracle is the requirement: under the
 * cost or the tokens each step's hint says what an hour of agent time took in that step — the
 * step's figure over its agent hours — in the page's compact numbers, named as the summary tile's
 * line is, the cost's as an estimate; a step with no agent time says none, nor does any step
 * under the agent time. It is a ratio, so an hour or a minute of a single day says one as a day
 * does. Every figure is made up so that each rate comes out exact by hand.
 */
import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'

import SpendingDays from '@/pages/analytics/components/SpendingDays.vue'

import type { Measure } from '@/shared/api/analyticsAddress.ts'
import type { Usage } from '@/shared/api/analyticsApi.ts'
import { noteText, tooltipOf } from '@/shared/ui/tooltipAnchors.ts'

import { momentAt, serveUsage, task, usageAnswer } from '../fixtures/analytics.ts'
import { analyticsI18n } from '../support/analyticsReads.ts'

const MONDAY = new Date(2026, 10, 9)
/** Wednesday afternoon: Monday and Tuesday are over, Wednesday is not, its hour 14:00 running. */
const WEDNESDAY = new Date(2026, 10, 11, 14, 30)
const HOUR = 3600

function mountSteps(usage: Usage, measure: Measure, locale: 'en' | 'ru' = 'en') {
  return mount(SpendingDays, {
    props: { usage, by: 'work_item', measure, readAt: WEDNESDAY, accounts: 'loading' },
    global: { plugins: [analyticsI18n(locale)] },
  })
}

/**
 * Each step's line of its hour price: its note in the hint's grid, found by its key
 * (`data-note`), and the words of the step's hint, which a screen reader is given; null where it
 * has none.
 */
function hourLines(steps: ReturnType<typeof mountSteps>) {
  return steps.findAll('.period-column').map((step) => {
    const hint = tooltipOf(step.element)
    const grid = typeof hint === 'object' && hint ? hint.body : null
    const line = grid?.notes?.find((one) => typeof one === 'object' && one.key === 'per-hour')
    return typeof line === 'object'
      ? { text: noteText(line), figure: line.figure, said: step.attributes('data-tooltip') ?? '' }
      : null
  })
}

/** Each step's hour price, the figure after its line's name; null where it has none. */
const figures = (steps: ReturnType<typeof mountSteps>) =>
  hourLines(steps).map((line) => line?.figure ?? null)

/**
 * Three days: Monday five hours on two tasks, $118 and 7 million tokens anew — $23.6 and 1.4
 * million an hour; Tuesday a cost and tokens with no agent time; Wednesday, still running, one
 * hour, $9 and half a million tokens.
 */
const days = () =>
  usageAnswer({
    first: MONDAY,
    days: 3,
    end: WEDNESDAY,
    groupBy: ['work_item'],
    stretches: [
      {
        day: 0,
        group: { work_item: task(1, 'One') },
        spend: { seconds: 2 * HOUR, cost: 50, tokens: 3_000_000 },
      },
      {
        day: 0,
        group: { work_item: task(2, 'Two') },
        spend: { seconds: 3 * HOUR, cost: 68, tokens: 4_000_000 },
      },
      {
        day: 1,
        group: { work_item: task(1, 'One') },
        spend: { seconds: 0, cost: 4, tokens: 1000 },
      },
      {
        day: 2,
        group: { work_item: task(1, 'One') },
        spend: { seconds: HOUR, cost: 9, tokens: 500_000 },
      },
    ],
  }).usage

describe('the hour price in a day’s hint', () => {
  it('says the cost of an hour of agent time each day that worked, as an estimate', () => {
    const steps = mountSteps(days(), 'cost')
    const [monday] = hourLines(steps)
    const line = 'An estimate at API prices of an hour of agent time: $23.6/h'
    expect(monday?.text).toBe(line)
    // The words a screen reader is given say it on the line after the day's sum.
    expect(monday?.said.split('\n').slice(0, 2)).toEqual([
      'Monday, November 9: total $118.00',
      line,
    ])
    // No agent time, nothing to divide by: no line on Tuesday, though it has a cost. Wednesday,
    // still running, says the price of the hour it has worked so far.
    expect(figures(steps)).toEqual(['$23.6/h', null, '$9/h'])
  })

  it('says the tokens of an hour of agent time under the tokens', () => {
    const steps = mountSteps(days(), 'tokens')
    expect(figures(steps)).toEqual(['1.4M/h', null, '500K/h'])
    expect(hourLines(steps)[0]?.text).toBe('Tokens processed anew in an hour of agent time: 1.4M/h')
  })

  it('says the same in Russian', () => {
    const [monday] = hourLines(mountSteps(days(), 'cost', 'ru'))
    expect(monday?.text).toBe('Оценка по ценам API на час работы агентов: 23,6\u{A0}$/ч')
    expect(figures(mountSteps(days(), 'tokens', 'ru'))).toEqual([
      '1,4\u{A0}млн/ч',
      null,
      '500\u{A0}тыс./ч',
    ])
  })

  it('says none under the agent time itself', () => {
    const lines = hourLines(mountSteps(days(), 'time'))
    expect(lines, 'the three days').toHaveLength(3)
    expect(lines).toEqual([null, null, null])
  })
})

/**
 * Wednesday's work: at ten, twenty minutes for $2, $6 an hour; at noon, half an hour for $0.75,
 * $1.50 an hour; at 14:10, half a minute for five cents, $6 an hour again.
 */
const WORK = [
  { at: new Date(2026, 10, 11, 10, 20), seconds: 1200, cost: 2 },
  { at: new Date(2026, 10, 11, 12, 10), seconds: 1800, cost: 0.75 },
  { at: new Date(2026, 10, 11, 14, 10), seconds: 30, cost: 0.05 },
].map(({ at, ...spend }) => ({ at, group: { work_item: task(1, 'One') }, spend }))

/** Wednesday's work read from `from` to `to` by the `step`. */
function readBy(step: 'hour' | 'minute', from: string, to: string) {
  const query = new URLSearchParams({
    from,
    to,
    step,
    utc_offset: String(-WEDNESDAY.getTimezoneOffset()),
    group_by: 'work_item',
  })
  return serveUsage(WORK, query).usage
}

describe('the hour price of an hour or a minute', () => {
  it('is said in the hint of each hour that worked, and of none that did not', () => {
    const hours = mountSteps(readBy('hour', '2026-11-11', '2026-11-12'), 'cost')
    expect(hours.findAll('.period-column'), 'the hours of the day').toHaveLength(24)
    expect([10, 11, 12, 14].map((hour) => figures(hours)[hour])).toEqual([
      '$6/h',
      null,
      '$1.5/h',
      '$6/h',
    ])
  })

  it('is said in the hint of each minute that worked, and of none that did not', () => {
    const from = momentAt(new Date(2026, 10, 11, 14))
    const to = momentAt(new Date(2026, 10, 11, 15))
    const minutes = mountSteps(readBy('minute', from, to), 'cost')
    expect(minutes.findAll('.period-column'), 'the minutes of the hour').toHaveLength(60)
    expect([9, 10, 11].map((minute) => figures(minutes)[minute])).toEqual([null, '$6/h', null])
  })
})
