/**
 * A task's estimates on its card. The oracle is the connection contract's `plan-fact` of one task
 * and DESIGN.md (a card's «Agent’s estimate»): the plan, the agent time since the first estimate and what the newest one
 * leaves; the usual time to close from history alone, of the task's project and kind, or of its
 * kind where those are too few; every estimate with who named it; and nothing with no estimate.
 */
import { defineComponent, h } from 'vue'

import { flushPromises } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'

import InspectorPlanFact from '@/widgets/work-item-inspector/components/InspectorPlanFact.vue'

import type { ItemPlanFact, PlanFactComparison } from '@/shared/api/planFactApi.ts'
import type { WorkItemAgent } from '@/shared/api/planningModel.ts'
import { forgetLastReads } from '@/shared/lib/lastReads.ts'

import { richUsage } from '../fixtures/usage.ts'
import {
  itemPlanFact,
  planFactComparison,
  planFactFigures,
  projectKind,
} from '../support/planFactDouble.ts'
import { mountSummary } from './usageSummaryHost.ts'

afterEach(() => {
  vi.unstubAllGlobals()
  forgetLastReads()
  document.body.innerHTML = ''
})

const HOUR = 3600
const SESSION = '00000000-0000-4000-8000-00000000000a'
const AGENTS: WorkItemAgent[] = [
  {
    agent_id: 'agent00000000001',
    session_id: SESSION,
    agent_type: 'general-purpose',
    label: 'Build the export',
    started_at: '2026-12-01T09:00:00Z',
    last_activity_at: '2026-12-01T09:20:00Z',
    ended_at: null,
    steps: [],
    link: 'exact',
    coordinator_items: null,
  },
]
const named = (minutes: number, spent: number, over: object = {}) => ({
  minutes,
  named_at: '2026-12-01T09:00:00Z',
  session_id: SESSION,
  agent_id: null,
  model: 'model-a',
  plan: false,
  spent_seconds: spent * 60,
  ...over,
})
/** Planned at 45 minutes; after 50 of work, another agent said 30 more and has worked 20. */
const twice: Partial<ItemPlanFact> = {
  plan_minutes: 45,
  spent_seconds: 70 * 60,
  left_seconds: 10 * 60,
  forecast_seconds: 80 * 60,
  calendar_seconds: 3 * HOUR,
  estimates: [
    named(45, 70, { plan: true }),
    named(30, 20, { agent_id: 'agent00000000001', model: null }),
  ],
}
const once = (over: Partial<ItemPlanFact>): Partial<ItemPlanFact> => ({
  ...twice,
  estimates: [named(45, 20, { plan: true })],
  ...over,
})

type Answer = Partial<ItemPlanFact> | null
/** The two reads: the task's own, null failing it, and the closed tasks of its kind. */
function serve(item: () => Answer, history: Partial<PlanFactComparison> = {}) {
  const asked: string[] = []
  vi.stubGlobal(
    'fetch',
    vi.fn<typeof fetch>(async (input) => {
      const url = new URL(input as string, 'http://valkama.test')
      // The names of the sessions are read as they are drawn, and are no part of this.
      if (!url.pathname.endsWith('/plan-fact')) return new Response('{}', { status: 404 })
      asked.push(url.pathname + url.search)
      if (url.pathname === '/api/planning/plan-fact')
        return new Response(JSON.stringify(planFactComparison(history)))
      const answer = item()
      return answer
        ? new Response(JSON.stringify(itemPlanFact(answer)))
        : new Response('{}', { status: 500 })
    }),
  )
  return asked
}

const draw = () => h(InspectorPlanFact, { agents: AGENTS })
const Part = defineComponent(() => draw)

async function card(options: { locale?: 'en' | 'ru'; task?: null } = {}) {
  const wrapper = mountSummary(richUsage(), {
    locale: options.locale,
    part: Part,
    task: options.task === null ? undefined : { kind: 'task', projects: ['alpha'] },
  })
  await flushPromises()
  return wrapper
}

const said = (text: string) => text.replaceAll(/\s+/gu, ' ').trim()
const figures = (wrapper: Awaited<ReturnType<typeof card>>) =>
  Object.fromEntries(
    wrapper
      .findAll('[data-plan-fact]')
      .map((one) => [
        one.attributes('data-plan-fact'),
        [said(one.get('dt').text()), said(one.get('dd').text())],
      ]),
  )

describe('a task’s estimates on its card', () => {
  it('says the plan, what is spent and what is left, and the usual time to close', async () => {
    const own = planFactFigures(24, [1, 1, 1, HOUR, 25 * HOUR])
    const asked = serve(() => twice, {
      since: '2026-12-01T09:00:00Z',
      total: planFactFigures(90, [1, 1, 1, HOUR, 50 * HOUR]),
      by_project_kind: [projectKind('alpha', 'task', own)],
    })
    const wrapper = await card()
    expect(figures(wrapper)).toEqual({
      plan: ['Plan', '45 min'],
      spent: ['Spent since the estimate', '1 h 10 min'],
      left: ['Left', '≈ 10 min About 1 h 20 min in all.'],
      usual: [
        'Usual time to close',
        'up to 1 d 1 h 85% of similar tasks closed within it, out of 24. This one was taken 3 h ago.',
      ],
    })
    expect(asked.at(-1)).toBe('/api/planning/plan-fact?scope_kind=global&kind=task')
  })

  it('names who made each estimate, a step’s among them', async () => {
    serve(() => ({
      ...twice,
      steps: [
        {
          step_id: '00000000-0000-4000-8000-000000000103',
          text: 'Write the test',
          minutes: 10,
          named_at: '2026-12-01T09:10:00Z',
          session_id: SESSION,
          agent_id: 'agent00000000001',
          spent_seconds: 12 * 60,
          together: true,
        },
      ],
    }))
    const wrapper = await card()
    const rows = wrapper.findAll('[data-estimate]')
    expect(rows.map((row) => row.attributes('data-estimate'))).toEqual(['plan', 'again', 'step'])
    const [plan, again, step] = rows.map((row) => said(row.text()))
    expect(plan).toMatch(/^Plan 45 min.*model-a.*Spent after it: 1 h 10 min$/u)
    expect(plan).not.toContain('Build the export')
    expect(again).toMatch(/^Estimated again, left 30 min.*Build the export.*: 20 min$/u)
    expect(step).toMatch(
      /^Condition: Write the test 10 min.*Build the export.*with other conditions/u,
    )
  })

  it('takes the whole kind where the project has too few, and says when none has enough', async () => {
    serve(() => once({}), {
      since: '2026-12-01T09:00:00Z',
      total: planFactFigures(40, [1, 1, 1, HOUR, 50 * HOUR]),
      by_project_kind: [projectKind('alpha', 'task', planFactFigures(3))],
    })
    expect(figures(await card()).usual[1]).toMatch(/^up to 2 d 2 h .*out of 40/u)
    forgetLastReads()
    serve(() => once({}))
    const none = figures(await card())
    expect(none.usual).toBeUndefined()
    expect(none.taken).toEqual([
      'Since it was taken',
      '3 h The usual time to close appears after 20 closed tasks with a plan.',
    ])
  })

  it('says an estimate is used up and by how much, never a negative rest', async () => {
    serve(() =>
      once({
        spent_seconds: 57 * 60,
        left_seconds: 0,
        forecast_seconds: 57 * 60,
        estimates: [named(45, 57, { plan: true })],
      }),
    )
    expect(figures(await card({ locale: 'ru' })).left).toEqual([
      'Осталось',
      'оценка исчерпана Превышена на 12 мин.',
    ])
  })

  it('says of a closed task how long it took, and asks for no history', async () => {
    const asked = serve(() =>
      once({
        closed_at: '2026-12-01T12:00:00Z',
        plan_minutes: null,
        left_seconds: null,
        forecast_seconds: null,
        estimates: [named(45, 20)],
      }),
    )
    expect(figures(await card())).toEqual({
      plan: ['Plan', 'none The task was taken without an estimate.'],
      spent: ['Spent since the estimate', '1 h 10 min'],
      closed: ['From taking to closing', '3 h'],
    })
    expect(asked).toHaveLength(1)
  })

  it('draws nothing with no estimate, and asks nothing for a goal', async () => {
    const asked = serve(() => ({ calendar_seconds: 60 }))
    const bare = await card()
    expect(asked).toHaveLength(1)
    expect(said(bare.text())).toBe('')
    await card({ task: null })
    expect(asked).toHaveLength(1)
  })

  it('says a failed read failed, and reads again on retry', async () => {
    const answers: Answer[] = [null, once({})]
    serve(() => answers.shift() ?? null)
    const wrapper = await card()
    expect(wrapper.get('[role="status"]').text()).toContain('Could not read the estimates.')
    await wrapper.get('[role="status"] button').trigger('click')
    await flushPromises()
    expect(wrapper.find('[role="status"]').exists()).toBe(false)
    expect(figures(wrapper).plan).toEqual(['Plan', '45 min'])
  })
})
