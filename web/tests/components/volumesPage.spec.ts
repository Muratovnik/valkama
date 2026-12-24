/**
 * The Volumes page's goals and states against a double of the server's read (`volumesDouble`).
 * The oracle is the page's contract in DESIGN.md («Volumes»): the goals' tree says «closed N of
 * M», the count at acceptance or «—» with its reason, the two spending figures and the estimate
 * with the done tasks it is judged by; each goal's spending figures are the sums of the rows
 * under it, in fixtures whose sums the test writes out; under the kind and label filter the read
 * is asked for matching tasks alone; and the page's states — empty, failed, spending not counted,
 * a count at acceptance unknown, a space without goals, a project without spending.
 */
import { flushPromises } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'

import VolumesView from '@/pages/volumes/VolumesView.vue'

import type { OptionRow } from '@/shared/ui/choiceControls.ts'
import FacetFilter from '@/shared/ui/FacetFilter.vue'
import type { FacetSource } from '@/shared/ui/facetMenu.ts'
import SegmentedControl from '@/shared/ui/SegmentedControl.vue'

import { goalRow, spentOf, volumesAnswer, volumesDouble } from '../support/volumesDouble.ts'
import { checkReportRefresh } from './reportRefresh.ts'
import { figure, forgetShell, mountPage, PROJECT, SPACE } from './volumesPageHost.ts'

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
  forgetShell()
})

/** A goal whose two stages hold all its work, so each of its figures is the sum of theirs. */
function goalOfTwoStages() {
  // The stages: one hour and 10,000 tokens without the cancelled, two hours and 30,000 with
  // them; two hours and 20,000 tokens, the same with them.
  const first = goalRow({
    reference: 'MAIN-11',
    kind: 'stage',
    parent: 'MAIN-10',
    total: 4,
    closed: 1,
    spent: spentOf(3600, 10_000),
    spentWithCancelled: spentOf(7200, 30_000),
  })
  const second = goalRow({
    reference: 'MAIN-12',
    kind: 'stage',
    parent: 'MAIN-10',
    total: 2,
    closed: 2,
    spent: spentOf(7200, 20_000),
  })
  // The goal: 1 h + 2 h = 3 h and 10,000 + 20,000 = 30,000 tokens; with the cancelled
  // 2 h + 2 h = 4 h and 30,000 + 20,000 = 50,000.
  return goalRow({
    reference: 'MAIN-10',
    total: 6,
    closed: 3,
    baseline: 5,
    spent: spentOf(3 * 3600, 30_000),
    spentWithCancelled: spentOf(4 * 3600, 50_000),
    remaining: { seconds: 5 * 3600, anew: 40_000, basis: 7, estimated: 3, unestimated: 0 },
    children: [first, second],
  })
}

it('joins a pending Volumes refresh and allows retry after failure', async () => {
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] })
  const page = mountPage(volumesDouble(() => volumesAnswer({ categories: { active: 4 } })))
  await flushPromises()
  await checkReportRefresh(page, page.getComponent(VolumesView).vm.refresh, () => {
    expect(page.get('[data-number="active"] [data-part="figure"]').text()).toBe('4')
  })
})

it('reports a failed refresh to the shell while keeping the last data available', async () => {
  let failing = false
  let active = 12_345
  const page = mountPage(volumesDouble(answer))
  function answer() {
    if (failing) throw new Error('volumes unavailable')
    return volumesAnswer({ categories: { active } })
  }
  const report = page.getComponent(VolumesView)
  await flushPromises()
  expect(page.get('[data-number="active"] [data-part="figure"]').text()).toBe('12,345')
  failing = true
  expect(await report.vm.refresh()).toBe(false)
  expect(page.get('[data-number="active"] [data-part="figure"]').text()).toBe('12,345')
  expect(page.text()).toContain('Could not refresh.')
  expect(page.text()).toContain('Previous snapshot')

  failing = false
  active = 7
  expect(await report.vm.refresh()).toBe(true)
  expect(page.text()).not.toContain('Previous snapshot')
  expect(page.get('[data-count-window="current"] h2').text()).toBe('Now')
  expect(page.get('[data-number="active"] [data-part="figure"]').text()).toBe('7')
})

describe('the Volumes page’s goals', () => {
  it('isolates a section without losing the scope, figures or the tree', async () => {
    const reveal = vi.spyOn(Element.prototype, 'scrollIntoView')
    const double = volumesDouble(() => volumesAnswer({ goals: [goalOfTwoStages()] }))
    const page = mountPage(double)
    await flushPromises()
    const options = page.get('[aria-label="Show sections"]').findAll('[role="radio"]')
    const choose = (name: string) => options.find((one) => one.text() === name)?.trigger('click')
    const goal = page.get('tr[data-reference="MAIN-10"]')
    expect(goal.get('progress').attributes()).toMatchObject({ max: '6', value: '3' })
    expect(page.get('.volumes-flow').isVisible()).toBe(false)
    await choose('Flow')
    await flushPromises()
    expect(reveal).toHaveBeenLastCalledWith({ block: 'start' })
    expect(page.get('.volumes-flow').isVisible()).toBe(true)
    expect(goal.isVisible()).toBe(false)
    expect(page.get('[data-number="active"]').isVisible()).toBe(true)
    await choose('Goals')
    expect(goal.isVisible()).toBe(true)
    expect(page.get('.volumes-flow').isVisible()).toBe(false)
    await choose('All sections')
    expect(page.get('.volumes-flow').isVisible()).toBe(true)
    expect(goal.isVisible()).toBe(true)
    expect(double.asked).toHaveLength(1)
    reveal.mockRestore()
  })

  it('carries the displayed bounds into a custom period and names the recent pace separately', async () => {
    vi.useFakeTimers({ now: new Date(2030, 2, 6, 15), toFake: ['Date'] })
    const answer = volumesAnswer({ categories: { ready: 4 } })
    // Monday through Wednesday are part of the last seven days. The rest of
    // those seven added two more tasks and closed one more.
    answer.volumes.period.to = '2030-03-07T00:00:00+03:00'
    answer.volumes.flow.days = [
      { day: '2030-03-04', created: 1, closed: 0, decisions: 1, commits: 0 },
      { day: '2030-03-06', created: 0, closed: 2, decisions: 0, commits: 3 },
    ]
    answer.volumes.flow.totals = { created: 1, closed: 2, decisions: 1, commits: 3 }
    answer.volumes.flow.pace.open = 4
    answer.volumes.flow.pace.recent = { days: 7, created: 3, closed: 3, trend: 'steady' }
    const double = volumesDouble(() => answer)
    const page = mountPage(double)
    await flushPromises()
    const [week] = double.asked
    expect(week.get('from')).toBe('2030-03-04')
    expect(week.get('to')).toBe('2030-03-07')
    page.getComponent(SegmentedControl).vm.$emit('update:modelValue', 'custom')
    await flushPromises()
    const asked = double.asked.at(-1)
    expect(asked?.get('from')).toBe('2030-03-04')
    expect(asked?.get('to')).toBe('2030-03-07')

    const flow = page.get('[aria-label="Flow"]')
    expect(flow.findAll('h3').map((heading) => heading.text())).toEqual([
      expect.stringMatching(/^Selected period · .*4.*6.*2030$/u),
      'Recent pace up to today',
    ])
    expect(flow.get('[data-measure="created"] dd').text()).toBe('1')
    expect(flow.get('[data-measure="closed"] dd').text()).toBe('2')
    expect(flow.get('[data-region="pace"]').text()).toContain(
      'Last 7\u{A0}days: +3 tasks added, −3 tasks closed',
    )
    expect(page.get('[aria-label="Estimates"]').text()).toContain('across all dates')
  })

  it('shows historically completed tasks and identifies a label subset', async () => {
    const distribution = { median: 1, q1: 1, q3: 1, mean: 1 }
    const parent = {
      project: { id: 'alpha', name: 'Alpha', unknown: false as const, combinations: null },
      space: null,
      kind: 'task' as const,
      agent_seconds: distribution,
      tokens_anew: distribution,
      estimated_api_cost_usd: distribution,
    }
    const page = mountPage(
      volumesDouble(() =>
        volumesAnswer({
          estimates: {
            min_basis: 5,
            basis: 9,
            rows: [
              { ...parent, level: 'project_kind', label: null, tasks: 9 },
              { ...parent, level: 'project_kind_label', label: 'docs', tasks: 5 },
            ],
          },
        }),
      ),
    )
    await flushPromises()
    const report = page.get('[aria-label="Estimates"]')
    expect(report.isVisible()).toBe(true)
    expect(report.text()).toContain('Judged by 9 done tasks')
    expect(report.text()).toContain('across all dates')
    expect(report.get('[data-level="project_kind"] th').text()).toBe('Alpha · Task')
    const subgroup = report.get('[data-level="project_kind_label"]')
    expect(subgroup.get('th').text()).toBe('Label: docs')
    expect(subgroup.get('th').attributes('aria-label')).toBe('Alpha · Task, label docs')
    expect(subgroup.findAll('td')[0].text()).toBe('5')
  })

  it('distinguishes a zero count from a label excluded by the current filter', async () => {
    const page = mountPage(
      volumesDouble((query) => {
        const current = query.get('label')
        return volumesAnswer({
          categories: { ready: 1 },
          filter: current ? { kinds: [], labels: [current] } : null,
          outside: {
            byProject: [{ project: 'alpha', tasks: 1 }],
            byLabel: current
              ? [{ label: 'ui', tasks: 1 }]
              : [
                  { label: 'ui', tasks: 1 },
                  { label: 'docs', tasks: 1 },
                ],
          },
        })
      }),
    )
    await flushPromises()
    const outside = page.get('[aria-label="Outside goals"]')
    expect(outside.text()).toContain('these rows can overlap')
    expect(outside.get('[data-row="docs"] [data-category="ready"]').text()).toBe('1')
    page.getComponent(FacetFilter).vm.$emit('pick', 'label:ui', 'label', '')
    await flushPromises()
    expect(outside.text()).toContain('Other labels are excluded')
    expect(outside.find('[data-row="docs"]').exists()).toBe(false)
    const zero = outside.get('[data-row="ui"] [data-category="cancelled"]')
    expect(zero.attributes()).toHaveProperty('data-zero')
    expect(zero.text()).toBe('0')
  })

  it('says closed N of M, K, both spending figures and the estimate with its basis', async () => {
    const page = mountPage(volumesDouble(() => volumesAnswer({ goals: [goalOfTwoStages()] })))
    await flushPromises()

    expect(page.text()).toContain('over the goal’s lifetime')
    expect(figure(page, 'MAIN-10', 'closed').text()).toBe('3 of 6')
    expect(figure(page, 'MAIN-10', 'baseline').text()).toBe('5')
    expect(figure(page, 'MAIN-10', 'remaining').text()).toBe(
      '≈\u{A0}5\u{A0}h · 40K tokens from 7 done tasks',
    )

    // The sums the fixture writes out: 1 h + 2 h and 10K + 20K; 2 h + 2 h and 30K + 20K,
    // each with its cost, a dollar a million tokens in the fixture.
    expect(figure(page, 'MAIN-11', 'spent').text()).toBe('1\u{A0}h · 10K tokens · ≈\u{A0}$0.01')
    expect(figure(page, 'MAIN-12', 'spent').text()).toBe('2\u{A0}h · 20K tokens · ≈\u{A0}$0.02')
    expect(figure(page, 'MAIN-10', 'spent').text()).toBe('3\u{A0}h · 30K tokens · ≈\u{A0}$0.03')
    expect(figure(page, 'MAIN-11', 'spent-all').text()).toBe('2\u{A0}h · 30K tokens · ≈\u{A0}$0.03')
    expect(figure(page, 'MAIN-12', 'spent-all').text()).toBe('2\u{A0}h · 20K tokens · ≈\u{A0}$0.02')
    expect(figure(page, 'MAIN-10', 'spent-all').text()).toBe('4\u{A0}h · 50K tokens · ≈\u{A0}$0.05')
  })

  it('draws a goal of five levels, each under the one over it', async () => {
    let row = goalRow({ reference: 'MAIN-25', kind: 'stage', parent: 'MAIN-24' })
    for (let level = 4; level >= 1; level -= 1)
      row = goalRow({
        reference: `MAIN-${20 + level}`,
        kind: level === 1 ? 'goal' : 'stage',
        parent: level === 1 ? null : `MAIN-${19 + level}`,
        children: [row],
      })
    const page = mountPage(volumesDouble(() => volumesAnswer({ goals: [row] })))
    await flushPromises()

    const levels = page
      .findAll('tr[data-reference]')
      .map((one) => [one.attributes('data-reference'), one.attributes('aria-level')])
    expect(levels).toEqual([
      ['MAIN-21', '1'],
      ['MAIN-22', '2'],
      ['MAIN-23', '3'],
      ['MAIN-24', '4'],
      ['MAIN-25', '5'],
    ])
  })

  it('asks for the kind and label chosen, and shows K as «—» with why under them', async () => {
    const filtered = { kinds: ['task' as const], labels: ['ui'] }
    const double = volumesDouble((query) =>
      volumesAnswer({
        filter: query.getAll('kind').length ? filtered : null,
        outside: { byLabel: [{ label: 'ui', tasks: 1 }] },
        goals: [
          goalRow({
            reference: 'MAIN-10',
            total: 2,
            baselineAbsent: query.getAll('kind').length ? 'filtered' : null,
          }),
        ],
      }),
    )
    const page = mountPage(double)
    await flushPromises()
    expect(figure(page, 'MAIN-10', 'baseline').text()).toBe('2')

    const field = page.getComponent(FacetFilter)
    field.vm.$emit('pick', 'kind:task', 'kind', '')
    await flushPromises()
    field.vm.$emit('pick', 'label:ui', 'label', '')
    await flushPromises()

    expect(double.asked).toHaveLength(3)
    const last = double.asked.at(-1)
    expect(last?.getAll('kind')).toEqual(['task'])
    expect(last?.getAll('label')).toEqual(['ui'])
    expect(figure(page, 'MAIN-10', 'baseline').text()).toBe('— Filtered')
    expect(figure(page, 'MAIN-10', 'baseline').attributes('aria-description')).toBe(
      'The task count at acceptance covers the whole goal and cannot be filtered.',
    )
  })

  it('offers the labels the read names, and keeps the one chosen', async () => {
    const double = volumesDouble((query) =>
      volumesAnswer({
        categories: { ready: 2 },
        filter: { kinds: [], labels: query.getAll('label') },
        outside: {
          byLabel: [
            { label: 'ui', tasks: 1 },
            { label: null, tasks: 1 },
          ],
        },
      }),
    )
    const page = mountPage(double, SPACE, { state: { label: 'docs' } })
    await flushPromises()

    const field = page.getComponent(FacetFilter)
    const { source } = field.props() as { source: FacetSource<OptionRow> }
    const rows = source.values('label').rows
    expect(rows.map((option) => [option.text, option.selected])).toEqual([
      ['docs', true],
      ['ui', false],
    ])
    field.vm.$emit('pick', 'label:ui', 'label', '')
    await flushPromises()
    expect(double.asked.at(-1)?.getAll('label')).toEqual(['docs', 'ui'])
    expect(page.get('[aria-label="Outside goals"]').text()).toContain('Labels shown: docs, ui.')
    field.vm.$emit('remove-last')
    await flushPromises()
    expect(double.asked.at(-1)?.getAll('label')).toEqual(['docs'])
  })
})

describe('the Volumes page’s states', () => {
  it('drops old figures if a different filter fails, then retries the new filter', async () => {
    let fail = true
    const double = volumesDouble((query) => {
      if (query.has('kind') && fail) throw new Error('filter unavailable')
      return volumesAnswer({ categories: { active: query.has('kind') ? 2 : 7 } })
    })
    const page = mountPage(double)
    await flushPromises()
    const active = '[data-number="active"] [data-part="figure"]'
    expect(page.get(active).text()).toBe('7')
    page.getComponent(FacetFilter).vm.$emit('pick', 'kind:task', 'kind', '')
    await flushPromises()
    expect(page.find(active).exists()).toBe(false)
    fail = false
    await page.get('.platform-state-retry').trigger('click')
    await flushPromises()
    expect(page.get(active).text()).toBe('2')
  })

  it('shows the shared error panel when the first read fails, and reads again on retry', async () => {
    const double = volumesDouble(() => volumesAnswer({ categories: { active: 1 } }))
    const page = mountPage(double, SPACE, { fail: 1 })
    await flushPromises()
    expect(page.text()).toContain('Could not read the volumes.')

    const retry = page.findAll('button').find((one) => one.text().includes('Retry'))
    await retry?.trigger('click')
    await flushPromises()
    expect(page.find('[data-number="active"]').exists()).toBe(true)
  })

  it('says «—» with a hint, never 0, for spending of tasks begun before it was counted', async () => {
    const page = mountPage(
      volumesDouble(() =>
        volumesAnswer({
          goals: [goalRow({ reference: 'MAIN-10', total: 2, spent: spentOf(0, null, 2) })],
        }),
      ),
    )
    await flushPromises()
    const spent = figure(page, 'MAIN-10', 'spent')
    expect(spent.text()).toBe('—')
    expect(spent.attributes('aria-description')).toBe(
      'Not counted: its tasks began before usage was counted.',
    )
  })

  it('says «—» with why for the count at acceptance of a goal moved from before it was counted', async () => {
    const page = mountPage(
      volumesDouble(() =>
        volumesAnswer({
          goals: [goalRow({ reference: 'MAIN-10', total: 2, baselineAbsent: 'migrated' })],
        }),
      ),
    )
    await flushPromises()
    const baseline = figure(page, 'MAIN-10', 'baseline')
    expect(baseline.text()).toBe('— Not recorded')
    expect(baseline.attributes('aria-description')).toBe(
      'Unknown: it was accepted before tasks at acceptance were counted.',
    )
  })

  it('says a space without goals has none, and counts its work outside goals', async () => {
    const page = mountPage(
      volumesDouble(() =>
        volumesAnswer({
          categories: { ready: 3 },
          outside: {
            byProject: [
              { project: 'alpha', tasks: 2 },
              { project: null, tasks: 1 },
            ],
          },
        }),
      ),
    )
    await flushPromises()
    expect(page.text()).toContain('There are no goals in this scope')
    expect(page.findAll('tr[data-reference]')).toHaveLength(0)
    expect(page.get('tr[data-row="alpha"] [data-category="ready"]').text()).toBe('2')
    expect(page.get('tr[data-row="-"]').text()).toContain('No project')
    expect(page.get('.volumes-outside .volumes-heading-count').text()).toBe('3 tasks')
    expect(page.get('.volumes-outside-summary').text()).toContain('Open 3')
    const options = page.get('[aria-label="Show sections"]').findAll('[role="radio"]')
    await options.find((one) => one.text() === 'Goals')?.trigger('click')
    expect(page.get('[aria-label="Outside goals"]').isVisible()).toBe(false)
    expect(page.get('[aria-label="Goals"]').text()).toContain(
      'See standalone tasks in “Outside goals”.',
    )
  })

  it('says a project’s goal that spent nothing spent nothing, neither «—» nor 0', async () => {
    const page = mountPage(
      volumesDouble(() => volumesAnswer({ goals: [goalRow({ reference: 'MAIN-10', total: 1 })] })),
      PROJECT,
    )
    await flushPromises()
    expect(figure(page, 'MAIN-10', 'spent').text()).toBe('nothing spent')
    expect(figure(page, 'MAIN-10', 'spent-all').text()).toBe('nothing spent')
  })
})
