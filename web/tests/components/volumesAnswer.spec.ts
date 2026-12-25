/**
 * What the Volumes page answers first, against a double of the server's read (`volumesDouble`).
 * The oracle is the page's contract in DESIGN.md («Volumes»): two bars say how many tasks came and
 * how many closed lately, from the pace the flow section says; a goal's
 * spend carries its cost, marked where it leaves work out; and the field finds a goal by its
 * number or a word of its title, under folded rows too, narrowing nothing.
 */
import { flushPromises } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { Volumes } from '@/shared/api/volumesReadApi.ts'
import FacetFilter from '@/shared/ui/FacetFilter.vue'

import { goalRow, spentOf, volumesAnswer, volumesDouble } from '../support/volumesDouble.ts'
import { figure, forgetShell, mountPage } from './volumesPageHost.ts'
import type { Page } from './volumesPageHost.ts'

afterEach(() => {
  vi.unstubAllGlobals()
  localStorage.clear()
  forgetShell()
})

type Pace = Volumes['flow']['pace']

/** The page over a flow of `created` and `closed` tasks in the last seven days, `open` left. */
async function paced(
  { open, created, closed }: { closed: number; created: number; open: number },
  options: { attachedWork?: boolean; locale?: 'en' | 'ru' } = {},
) {
  const answer = volumesAnswer({ categories: { ready: 1 }, attachedWork: options.attachedWork })
  let trend: Pace['recent']['trend'] = 'steady'
  if (created !== closed) trend = created > closed ? 'growing' : 'converging'
  // The first day lies before the window, so the scope is older than the pace is read from.
  const pace: Pace = {
    open,
    recent: { days: 7, created, closed, trend },
    series: [
      {
        day: '2020-01-01',
        created: open + closed,
        closed: 0,
        total: open + closed,
        closed_total: 0,
      },
    ],
  }
  const flow = { ...answer.volumes.flow, pace }
  const page = mountPage(
    volumesDouble(() => ({ ...answer, volumes: { ...answer.volumes, flow } })),
    undefined,
    { locale: options.locale },
  )
  await flushPromises()
  return page
}

const recent = (page: Page) => page.get('[data-region="recent"]')
const said = (page: Page) => recent(page).get('button').attributes('aria-description')
/** Each bar as its name, its figure and its length. */
const bars = (page: Page) =>
  recent(page)
    .findAll('[data-measure]')
    .map((row) => [row.text(), row.get('.series-fill').attributes('style')])

describe('what came and what closed lately', () => {
  it('draws the pace the flow section says on one scale, and opens that section', async () => {
    const page = await paced({ open: 214, created: 50, closed: 40 })
    expect(recent(page).get('h2').text()).toBe('In 7 days')
    expect(bars(page)).toEqual([
      ['Came50', 'inline-size: 100%;'],
      ['Closed40', 'inline-size: 80%;'],
    ])
    const flow = page.get('.volumes-flow')
    expect(flow.get('[data-region="pace"]').text()).toContain('+50')
    expect(flow.get('[data-region="pace"]').text()).toContain('−40')
    const shown = () => page.get('[aria-label="Show sections"] [aria-checked="true"]').text()
    expect(shown()).toBe('All sections')
    await recent(page).get('button').trigger('click')
    await flushPromises()
    expect(shown()).toBe('Flow')
  })

  it.each([
    [{ open: 214, created: 41, closed: 40 }, 'Открытых задач стало больше на\u{A0}1'],
    [{ open: 1, created: 0, closed: 9 }, 'Открытых задач стало меньше на\u{A0}9'],
    [{ open: 2, created: 5, closed: 5 }, 'Закрыто столько же, сколько пришло'],
    [{ open: 5, created: 0, closed: 0 }, 'Задачи не добавлялись и не закрывались'],
  ])('says in its hint what that did to the open ones: %o', async (pace, words) => {
    expect(said(await paced(pace, { locale: 'ru' }))).toBe(`${words} · Показать поток по дням`)
  })

  it('says that it leaves out the work of an attached store', async () => {
    const page = await paced({ open: 3, created: 1, closed: 2 }, { attachedWork: true })
    expect(said(page)).toBe(
      '1 fewer task open than before · Main store only · Show the flow by day',
    )
  })
})

describe('a goal’s cost', () => {
  it('stands after its time and tokens, marked where some work is left out of it', async () => {
    const unpriced = { ...spentOf(3600, 2_000_000), unpriced_tokens: 500_000 }
    const unknown = { ...unpriced, estimated_api_cost_usd: null }
    const page = mountPage(
      volumesDouble(() =>
        volumesAnswer({
          goals: [
            goalRow({
              reference: 'MAIN-1',
              spent: spentOf(3600, 2_000_000),
              spentWithCancelled: unpriced,
            }),
            goalRow({
              reference: 'MAIN-2',
              spent: unknown,
              spentWithCancelled: spentOf(3600, 2_000_000, 1),
            }),
            goalRow({ reference: 'MAIN-3', spent: unpriced, spentWithCancelled: unpriced }),
          ],
        }),
      ),
    )
    await flushPromises()
    const priced = figure(page, 'MAIN-1', 'spent')
    expect(priced.text()).toBe('1\u{A0}h · 2M tokens · ≈\u{A0}$2.00')
    expect(priced.attributes('aria-description')).toBe(
      'Including cancelled: 1\u{A0}h · 2M tokens · ≈\u{A0}$2.00 (partial).',
    )
    const free = figure(page, 'MAIN-2', 'spent')
    expect(free.text()).toBe('1\u{A0}h · 2M tokens · no price')
    // A task begun before usage was counted leaves its cost out as it does its tokens.
    expect(free.attributes('aria-description')).toContain(
      'Including cancelled: 1\u{A0}h · 2M tokens+ · ≈\u{A0}$2.00 (partial).',
    )
    const partly = figure(page, 'MAIN-3', 'spent')
    expect(partly.text()).toBe('1\u{A0}h · 2M tokens · ≈\u{A0}$2.00 (partial)')
    expect(partly.attributes('aria-description')).toBe(
      'Without a price · 500K tokens including cache reads',
    )
  })
})

/** A goal of finished work, folded by the rule, over the stage sought, and another goal. */
const goals = () => [
  goalRow({ reference: 'MAIN-31', title: 'Print the labels' }),
  goalRow({
    reference: 'MAIN-40',
    title: 'Ship the release',
    children: [
      {
        ...goalRow({
          reference: 'MAIN-47',
          title: 'Measure the harbour',
          kind: 'stage',
          parent: 'MAIN-40',
        }),
        open: false,
      },
    ],
  }),
]

async function found(page: Page, text: string) {
  const input = page.getComponent(FacetFilter).get('input')
  await input.setValue(text)
  return page.getComponent(FacetFilter).findAll('[role="option"]')
}

describe('the field finds a goal', () => {
  it.each(['47', 'main-47', 'HARBOUR'])(
    'by «%s», opening the rows it stands under',
    async (text) => {
      const double = volumesDouble(() => volumesAnswer({ goals: goals() }))
      const page = mountPage(double)
      await flushPromises()
      expect(page.find('tr[data-reference="MAIN-47"]').exists()).toBe(false)
      const flow = page
        .findAll('.volumes-sections [role="radio"]')
        .find((one) => one.text() === 'Flow')
      await flow?.trigger('click')

      const options = await found(page, text)
      expect(options.map((one) => one.text())).toEqual(['MAIN-47 Measure the harbour'])
      await options[0].trigger('click')
      await flushPromises()

      expect(document.activeElement).toBe(page.get('tr[data-reference="MAIN-47"]').element)
      expect(page.get('.volumes-goals').isVisible()).toBe(true)
      // It narrows nothing: no chip, no other read.
      expect(page.find('[data-filter-chip]').exists()).toBe(false)
      expect(double.asked).toHaveLength(1)
      expect(page.find('tr[data-reference="MAIN-31"]').exists()).toBe(true)
    },
  )

  it('still finds a kind, and says when nothing matches', async () => {
    const page = mountPage(volumesDouble(() => volumesAnswer({ goals: goals() })))
    await flushPromises()
    const kinds = await found(page, 'bug')
    expect(kinds.map((one) => one.text())).toEqual(['Bug'])
    expect(await found(page, 'MAIN-99')).toHaveLength(0)
    expect(page.getComponent(FacetFilter).text()).toContain('No matches')
  })
})
