/**
 * The overview of the Analytics page, where the page opens. The oracle is the requirement: the
 * figures choose the measure and say a steep rise from the little it rose from; the chart holds
 * the period before as an outline, in the table too, and a single day by the hour; what changed
 * names the projects, models and tasks that moved most and what is left, so that each column adds
 * up to the whole change; a card of first values for tasks, models, roles and projects,
 * no projects at a project's scope; and each part that could not be read says so in its place,
 * leaving the rest.
 */
import { flushPromises, mount } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import SpendingDays from '@/pages/analytics/components/SpendingDays.vue'
import SpendingTiles from '@/pages/analytics/components/SpendingTiles.vue'

import { LOADING_DELAY_MS, LOADING_MIN_SHOWN_MS } from '@/shared/ui/loadingPresence.ts'
import PeriodColumns from '@/shared/ui/PeriodColumns.vue'
import VIcon from '@/shared/ui/VIcon.vue'

import {
  figuresAnswer,
  momentAt,
  noTask,
  serveUsage,
  task,
  usageAnswer,
  value,
} from '../fixtures/analytics.ts'
import type { TimedStretch } from '../fixtures/analytics.ts'
import { waitSeen } from '../fixtures/waits.ts'
import { analyticsI18n, mountAnalytics, stubAnalyticsReads } from '../support/analyticsReads.ts'
import { showView } from '../support/chartViews.ts'
import { saidBy } from '../support/liveRegion.ts'

/** Wednesday afternoon, the moment the page's reads are asked at. */
const NOW = new Date(2026, 10, 11, 14, 30)
const MONDAY = new Date(2026, 10, 9)

const ONE = task(1, 'One')
const TWO = task(2, 'Two')

/**
 * This week an hour on One and two on Two; the Monday of the week before two hours on One. So
 * Two rose by two hours from nothing and One fell by an hour.
 */
const WORLD: TimedStretch[] = [
  {
    at: new Date(2026, 10, 9, 10),
    group: {
      work_item: ONE,
      model: value('model-a'),
      project: value('alpha'),
      role: value('main'),
    },
    spend: { seconds: 3600 },
  },
  {
    at: new Date(2026, 10, 10, 10),
    group: {
      work_item: TWO,
      model: value('model-b'),
      project: value('beta'),
      role: value('review'),
    },
    spend: { seconds: 7200 },
  },
  {
    at: new Date(2026, 10, 2, 10),
    group: {
      work_item: ONE,
      model: value('model-a'),
      project: value('alpha'),
      role: value('main'),
    },
    spend: { seconds: 7200 },
  },
]

/** The same days of the week before, which the page reads beside this week. */
const weekBefore = (query: URLSearchParams) =>
  (query.get('from')?.includes('T') ?? false) && query.get('group_by') === 'work_item'
/** The period before by project, whose steps the chart outlines. */
const outline = (query: URLSearchParams) =>
  (query.get('from')?.includes('T') ?? false) && query.get('group_by') === 'project'

const cards = (page: VueWrapper) =>
  page.findAll('.overview-top').map((one) => one.attributes('data-card'))
const card = (page: VueWrapper, dimension: string) => page.get(`[data-card="${dimension}"]`)
const words = (text: string) => text.replaceAll(/\s+/gu, ' ').trim()

/** A column of what changed: each line's way, name and amount, the rest's way empty. */
const changed = (page: VueWrapper, dimension: string) =>
  page
    .get(`[data-changed="${dimension}"]`)
    .findAll('.overview-changes-line')
    .map((line) => [
      line.attributes('data-way') ?? '',
      ...['name', 'amount'].map((part) => words(line.find(`.overview-changes-${part}`).text())),
    ])

/** A value two hours up and one an hour down, the way the week moved first. */
const upAndDown = (up: string, down: string) => [
  ['up', up, '+ 2 h'],
  ['down', down, '− 1 h'],
]

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: NOW })
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('the overview on the page', () => {
  it('asks each card its own read, but the tasks, which are the overview’s own answer', async () => {
    const reads = stubAnalyticsReads((query) => serveUsage(WORLD, query))
    const page = await mountAnalytics()
    // The roles have no card: the rail's tile says both.
    expect(cards(page)).toEqual(['work_item', 'model', 'project'])
    // This week and the same days of the week before, by task, the first shared with the rail's
    // tile of tasks; nothing more for the tasks' card.
    expect(reads.grouped('work_item')).toHaveLength(2)
    // Each card's read, the same as the rail's tile of that dimension and read once for both, and
    // the days before by the two dimensions the change is explained by; the roles' read is the
    // rail's tile's alone.
    for (const [dimension, asked] of [
      ['model', 2],
      ['project', 2],
      ['role', 1],
    ] as const)
      expect(reads.grouped(dimension), dimension).toHaveLength(asked)
    expect(reads.asked.filter((query) => outline(query))).toHaveLength(1)
    expect(words(card(page, 'model').text())).toContain('model-b')
  })

  it('leaves a value with nothing in the period out of its card', async () => {
    // Four models with time this week, a fifth with tokens and no time at all.
    const models: TimedStretch[] = [1, 2, 3, 4, 0].map((hours, index) => ({
      at: new Date(2026, 10, 9, 10 + index),
      group: { work_item: ONE, model: value(`model-${index}`) },
      spend: { seconds: hours * 3600, tokens: 100 },
    }))
    stubAnalyticsReads((query) => serveUsage(models, query))
    const page = await mountAnalytics()
    const rows = card(page, 'model').findAll('.ranked-row')
    expect(rows).toHaveLength(4)
    expect(words(card(page, 'model').text())).not.toContain('model-4')
  })

  it('ranks work on no task in the tasks’ card by its figure, neutral, quiet and leading nowhere', async () => {
    const onNoTask: TimedStretch = {
      at: new Date(2026, 10, 10, 12),
      group: { work_item: noTask },
      spend: { seconds: 3 * 3600 },
    }
    stubAnalyticsReads((query) => serveUsage([...WORLD, onNoTask], query))
    const page = await mountAnalytics()
    const rows = card(page, 'work_item').findAll('.ranked-line')
    // Three hours on no task, two on Two, one on One: no task first, by its figure.
    expect(rows.map((row) => row.attributes('data-key'))).toEqual([
      'none',
      `v:${TWO.id}`,
      `v:${ONE.id}`,
    ])
    const [none, two, one] = rows
    expect(none?.attributes('href')).toBeUndefined()
    expect(none?.get('.ranked-label').classes()).toContain('ranked-quiet')
    expect(none?.get('.ranked-bar').attributes('data-slot')).toBe('apart')
    // The tasks in their hues of the page, by their rank among the tasks.
    expect(two?.get('.ranked-bar').attributes('data-slot')).toBe('1')
    expect(one?.get('.ranked-bar').attributes('data-slot')).toBe('2')
  })

  it('leaves the projects out at a project’s scope, where every figure is that project’s', async () => {
    const reads = stubAnalyticsReads((query) => serveUsage(WORLD, query))
    const page = await mountAnalytics({ projectId: 'alpha' })
    expect(cards(page)).toEqual(['work_item', 'model'])
    // Read by project all the same, for the chart and the outline behind it, both of the one
    // project (`overviewChart.spec.ts`); what changed has no column of it.
    expect(reads.grouped('project')).toHaveLength(2)
    const columns = page.findAll('[data-changed]').map((one) => one.attributes('data-changed'))
    expect(columns).toEqual(['model', 'work_item'])
  })

  it('explains the change by project, model and task, each adding up to the whole', async () => {
    stubAnalyticsReads((query) => serveUsage(WORLD, query))
    const page = await mountAnalytics()
    // Three hours against two. The sign stands a thin space from the amount, as the figures' own
    // spacing has it.
    expect(words(page.get('.overview-changes [data-part="whole"]').text())).toBe('+ 1 h')
    // The amount stands before the period, or its days read as one more term of a sum.
    expect(words(page.get('.overview-changes-head').text())).toMatch(
      /^Agent time: \+ 1 h against /u,
    )
    const columns = page.findAll('[data-changed]').map((one) => one.attributes('data-changed'))
    expect(columns).toEqual(['project', 'model', 'work_item'])
    expect(changed(page, 'project')).toEqual(upAndDown('beta', 'alpha'))
    expect(changed(page, 'model')).toEqual(upAndDown('model-b', 'model-a'))
    expect(changed(page, 'work_item')).toEqual(upAndDown('MAIN-2 Two', 'MAIN-1 One'))
  })

  it('says what is left beyond the values it names', async () => {
    const work = (at: Date, project: string, hours: number): TimedStretch => ({
      at,
      group: { work_item: ONE, model: value('model-a'), project: value(project) },
      spend: { seconds: hours * 3600 },
    })
    // Five projects of one to five hours, against one hour of the fifth the week before.
    const world = [1, 2, 3, 4, 5].map((hours) =>
      work(new Date(2026, 10, 9, 10), `project-${hours}`, hours),
    )
    world.push(work(new Date(2026, 10, 2, 10), 'project-5', 1))
    stubAnalyticsReads((query) => serveUsage(world, query))
    const page = await mountAnalytics()
    expect(words(page.get('.overview-changes [data-part="whole"]').text())).toBe('+ 14 h')
    // 4 + 4 + 3 named, 2 + 1 left: fourteen.
    expect(changed(page, 'project')).toEqual([
      ['up', 'project-4', '+ 4 h'],
      ['up', 'project-5', '+ 4 h'],
      ['up', 'project-3', '+ 3 h'],
      ['', 'The rest', '+ 3 h'],
    ])
    expect(changed(page, 'model')).toEqual([['up', 'model-a', '+ 14 h']])
  })

  it('says in its column that the days before by a dimension could not be read, and keeps the others', async () => {
    stubAnalyticsReads((query) =>
      query.get('from')?.includes('T') && query.get('group_by') === 'model'
        ? { status: 500 }
        : serveUsage(WORLD, query),
    )
    const page = await mountAnalytics()
    expect(words(page.get('[data-changed="model"]').text())).toContain('could not be loaded')
    expect(changed(page, 'project')).toHaveLength(2)
    expect(page.find('.analytics-bar .refresh-failed').exists()).toBe(false)
  })

  it('says a card could not be read in that card and shows the others', async () => {
    stubAnalyticsReads((query) =>
      query.get('group_by') === 'model' ? { status: 500 } : serveUsage(WORLD, query),
    )
    const page = await mountAnalytics()
    expect(words(card(page, 'model').text())).toContain('The values could not be loaded.')
    expect(card(page, 'project').findAll('.ranked-row')).toHaveLength(2)
  })

  it("holds a card's first read as its wait: said at once, shown after the delay, held for the minimum", async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'], now: NOW })
    let holding = true
    const reads = stubAnalyticsReads((query) =>
      holding && query.get('group_by') === 'model' ? 'hold' : serveUsage(WORLD, query),
    )
    const page = await mountAnalytics()
    const said = saidBy(page.get('.analytics-read-wait').element)
    const seen = () => waitSeen(card(page, 'model').get('.overview-top-wait'))
    expect(said).toEqual([''])
    expect(seen()).toBe(false)
    vi.advanceTimersByTime(LOADING_DELAY_MS)
    await page.vm.$nextTick()
    expect(seen()).toBe(true)

    holding = false
    for (const held of reads.held) held.release(serveUsage(WORLD, held.query))
    await flushPromises()
    vi.advanceTimersByTime(LOADING_MIN_SHOWN_MS - 1)
    await page.vm.$nextTick()
    expect(seen()).toBe(true)
    vi.advanceTimersByTime(1)
    await page.vm.$nextTick()
    expect(card(page, 'model').findAll('.ranked-row').length).toBeGreaterThan(0)
    expect(said).toEqual(['', 'Loading', ''])
  })

  it('says the week before was not read where the changes stand, and reads it again', async () => {
    let failing = true
    const reads = stubAnalyticsReads((query) =>
      failing && weekBefore(query) ? { status: 500 } : serveUsage(WORLD, query),
    )
    const page = await mountAnalytics()
    const changes = page.get('.overview-changes')
    expect(words(changes.text())).toContain(
      'The period before could not be loaded, so nothing is compared.',
    )
    expect(changes.findAll('.overview-changes-line')).toHaveLength(0)
    expect(changes.findAll('[data-changed]')).toHaveLength(0)

    failing = false
    const asked = reads.asked.filter((query) => weekBefore(query)).length
    await changes.get('button').trigger('click')
    await flushPromises()
    expect(reads.asked.filter((query) => weekBefore(query)).length).toBeGreaterThan(asked)
    expect(page.findAll('[data-changed="work_item"] [data-way]')).toHaveLength(2)
  })

  it('says in the bar that the outline could not be read, and draws the period alone', async () => {
    stubAnalyticsReads((query) => (outline(query) ? { status: 500 } : serveUsage(WORLD, query)))
    const page = await mountAnalytics()
    expect(page.find('.analytics-bar .refresh-failed:not(.refresh-failed-held)').exists()).toBe(
      true,
    )
    expect(words(page.get('.spending-days').text())).not.toContain('could not')
    // The chart is handed its three periods with no figure of a period before to outline; the
    // test of the period before below shows the same figures handed over where it was read.
    const drawn = page.getComponent(PeriodColumns).props('columns')
    expect(drawn).toHaveLength(3)
    expect(drawn.filter((column) => column.before !== undefined)).toEqual([])
  })
})

describe('the period before on the overview', () => {
  /**
   * Half an hour on the evening before the past four weeks begin: inside the period of their
   * length right before them, which their figures are compared with, and outside the same days
   * four weeks back, which end at this afternoon's hour.
   */
  const EVENING: TimedStretch = {
    at: new Date(2026, 9, 14, 18),
    group: {
      work_item: ONE,
      model: value('model-a'),
      project: value('alpha'),
      role: value('main'),
    },
    spend: { seconds: 1800 },
  }
  const span = (period: { from: string; to: string }) => [
    Date.parse(period.from),
    Date.parse(period.to),
  ]

  for (const [name, routeState] of [
    ['this week', {}],
    ['the past four weeks', { period: 'weeks4' }],
    ['a custom range', { period: 'custom', from: '2026-11-03', to: '2026-11-11' }],
  ] as const)
    it(`compares full totals and marks only matching hours: ${name}`, async () => {
      const served: ReturnType<typeof serveUsage>['usage'][] = []
      stubAnalyticsReads((query) => {
        const answer = serveUsage([...WORLD, EVENING], query)
        served.push(answer.usage)
        return answer
      })
      const page = await mountAnalytics({ routeState })
      // What the figures are compared with, as the tiles hold it.
      const cells = page.findComponent(SpendingTiles).props('usage').comparison
      if (!cells) throw new Error('the tiles compare with nothing')
      const shown = served[0]?.period
      if (!shown) throw new Error('the page read nothing')
      // The four-week outline also needs the final morning, without the evening.
      const earlier = served.filter(
        (usage) => Date.parse(usage.period.to) <= Date.parse(shown.from),
      )
      const fourWeeks = 'period' in routeState && routeState.period === 'weeks4'
      const bounds = earlier.map((usage) => span(usage.period))
      expect(bounds).toContainEqual(span(cells.period))
      const [from, to] = span(cells.period)
      expect(bounds.filter(([a, b]) => a !== from || b !== to)).toEqual(
        fourWeeks
          ? [[new Date(2026, 9, 14).getTime(), new Date(2026, 9, 14, 14, 30).getTime()]]
          : [],
      )
      // Before matching hours, the days add up to the figure the tiles compare with.
      const outlined = page.findComponent(SpendingDays).props('before')
      expect(Array.isArray(outlined), `the outline stands at ${String(outlined)}`).toBe(true)
      const steps = Array.isArray(outlined) ? outlined : []
      const seconds = steps.reduce((sum, step) => sum + step.agent_seconds, 0)
      expect(seconds).toBe(cells.total.agent_seconds)

      const drawn = page.getComponent(PeriodColumns).props('columns')
      expect(drawn.length).toBeGreaterThan(0)
      if (fourWeeks) expect(drawn.at(-1)?.before).toBe(0)
      expect(drawn.filter((column) => column.before === undefined)).toEqual([])
    })
})

describe('the overview’s chart', () => {
  it('holds the period before in a column of the table, step by step', async () => {
    const usage = usageAnswer({
      first: MONDAY,
      days: 3,
      end: NOW,
      groupBy: ['work_item'],
      stretches: [{ day: 0, group: { work_item: ONE }, spend: { seconds: 3600 } }],
    }).usage
    const before = usageAnswer({
      first: new Date(2026, 10, 2),
      end: new Date(2026, 10, 4, 14, 30),
      days: 3,
      groupBy: [],
      stretches: [
        { day: 0, group: {}, spend: { seconds: 7200 } },
        { day: 1, group: {}, spend: { seconds: 1800 } },
      ],
    }).usage.series
    const days = mount(SpendingDays, {
      props: {
        usage,
        before,
        by: 'work_item',
        measure: 'time',
        readAt: NOW,
        accounts: 'loading',
      },
      global: { plugins: [analyticsI18n()] },
    })
    await showView(days, '.spending-days', 'Table')
    const headings = days.findAll('thead th').map((one) => one.text())
    const at = headings.indexOf('period before')
    expect(at).toBeGreaterThan(headings.indexOf('Total'))
    const column = days
      .findAll('tbody tr')
      .map((row) => words(row.element.children.item(at)?.textContent ?? ''))
    // A zero reads as every zero of agent time on the page does, in its unit.
    expect(column).toEqual(['2 h', '30 min', '0 min'])
  })

  it('stands a single day by the hour, and each hour of a past day narrows the view as a day does', () => {
    const query = new URLSearchParams({
      from: '2026-11-10',
      to: '2026-11-11',
      utc_offset: String(-MONDAY.getTimezoneOffset()),
      step: 'hour',
      group_by: 'work_item',
    })
    const { usage } = serveUsage(WORLD, query)
    const days = mount(SpendingDays, {
      props: {
        usage,
        by: 'work_item',
        measure: 'time',
        readAt: NOW,
        accounts: 'loading',
      },
      global: { plugins: [analyticsI18n()] },
    })
    expect(days.text()).toContain('Agent time per hour, by task')
    expect(days.findAll('.period-column')).toHaveLength(24)
    // Monday is past at Wednesday's reading, so every one of its hours has begun and acts.
    expect(days.findAll('button.period-column')).toHaveLength(24)
  })
})

describe('the figures of the overview', () => {
  const before = {
    from: momentAt(new Date(2026, 10, 2)),
    to: momentAt(new Date(2026, 10, 9)),
  }
  const mountTiles = (seconds: number, was: number) =>
    mount(SpendingTiles, {
      props: {
        usage: figuresAnswer({ seconds }, { ...before, spent: { seconds: was } }),
        readAt: new Date(2026, 10, 11, 14, 30),
        measure: 'time',
      },
      global: { plugins: [analyticsI18n()] },
    })

  it('say a rise to ten times its base or more from the base, not as a share', () => {
    const steep = words(mountTiles(3000, 120).get('[role="radio"][aria-checked="true"]').text())
    expect(steep).toContain('↑ from 2 min in Nov 2 – 8')
    expect(steep).not.toContain('%')
    const gentle = words(mountTiles(1080, 120).get('[role="radio"][aria-checked="true"]').text())
    expect(gentle).toContain('↑ 800% against Nov 2 – 8')
  })

  it('mark the measure chosen by more than its colour', () => {
    const tiles = mountTiles(3000, 120)
    // Marked by a check beside its name as well as by its ground (SpendingTiles' docstring).
    const radios = tiles.findAll('[role="radio"]')
    expect(radios.length).toBeGreaterThan(1)
    const checked = radios.map((one) =>
      one
        .findAllComponents(VIcon)
        .some((icon: VueWrapper<InstanceType<typeof VIcon>>) => icon.props('name') === 'check'),
    )
    expect(checked).toEqual(radios.map((one) => one.attributes('aria-checked') === 'true'))
    expect(checked.filter(Boolean)).toHaveLength(1)
  })
})
