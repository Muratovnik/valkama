/**
 * How agents' estimates went, in the estimates section of Volumes. The oracle is the page's
 * contract (DESIGN.md «Volumes»; the connection contract's `plan-fact`): the comparison stands under
 * the done work estimates are judged by and says so; its rows are all tasks, each model at each
 * effort, and each project and kind; a row of fewer than twenty tasks says there is too little
 * data; it is asked for the page's scope and filter, and a failure leaves the rest of the page.
 */
import { flushPromises } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { planFactComparison, planFactFigures, projectKind } from '../support/planFactDouble.ts'
import { volumesAnswer, volumesDouble } from '../support/volumesDouble.ts'
import { json, mountPage, PROJECT } from './volumesPageHost.ts'
import type { Page } from './volumesPageHost.ts'

afterEach(() => {
  vi.unstubAllGlobals()
  document.body.innerHTML = ''
})

const HOUR = 3600
const compared = planFactComparison({
  since: '2026-12-01T09:00:00Z',
  without_plan: 4,
  after_work: 3,
  total: planFactFigures(31, [0.4, 0.55, 2.5, 2 * HOUR, 26 * HOUR]),
  by_model: [
    { model: 'model-a', effort: 'high', ...planFactFigures(24, [0.5, 0.6, 2, HOUR, 5 * HOUR]) },
    { model: 'model-a', effort: 'low', ...planFactFigures(6) },
    { model: null, effort: null, ...planFactFigures(1) },
  ],
  by_project_kind: [
    projectKind('alpha', 'task', planFactFigures(22, [1.75, 0.7, 1.8, HOUR, 3 * HOUR])),
    projectKind('alpha', 'bug', planFactFigures(9)),
  ],
})

async function open(answer: () => Response, locale: 'en' | 'ru' = 'en') {
  const asked: URL[] = []
  const page = mountPage(
    volumesDouble(() => volumesAnswer({ categories: { completed: 40 } })),
    PROJECT,
    {
      locale,
      state: { section: 'estimates', kind: 'task' },
      other(url) {
        if (url.pathname !== '/api/planning/plan-fact') return null
        asked.push(url)
        return answer()
      },
    },
  )
  await flushPromises()
  return { asked, page, part: page.get('.volumes-plan-fact') }
}

const rows = (part: ReturnType<Page['get']>) =>
  part
    .findAll('tr[data-level]')
    .map((row) => [
      row.attributes('data-level'),
      ...row.findAll('th, td').map((cell) => cell.text().replaceAll('\u{A0}', ' ')),
    ])

describe('agents’ estimates in Volumes', () => {
  it('compares plan and fact by model and effort and by project and kind', async () => {
    const { asked, page, part } = await open(() => json(compared))
    expect(rows(part)).toEqual([
      ['total', 'All tasks', '31', '40%', '55%', '2.5×', '2 h', '1 d 2 h'],
      ['model', 'model-a · high', '24', '50%', '60%', '2×', '1 h', '5 h'],
      ['model', 'model-a · low', '6', 'too little data'],
      ['model', 'Unknown model', '1', 'too little data'],
      ['project_kind', 'alpha · Task', '22', '175%', '70%', '1.8×', '1 h', '3 h'],
      ['project_kind', 'alpha · Bug', '9', 'too little data'],
    ])
    expect(part.get('[data-region="plan-fact-verdict"]').text()).toBe(
      'A task usually takes 40% of its planned time.',
    )
    expect(part.get('[data-region="plan-fact-left-out"]').text()).toBe(
      'Taken without an estimate: 4. Estimated when the work was done: 3.',
    )
    // The scope and the filter of the page, and no period.
    expect(asked.map((url) => url.searchParams.toString())).toEqual([
      'scope_kind=space&data_scope_id=00000000-0000-4000-8000-0000000000aa&space_key=MAIN' +
        '&project_id=alpha&kind=task',
    ])
    // What is left keeps resting on done tasks: their table comes first.
    const order = page.get('.volumes-estimates').element.compareDocumentPosition(part.element)
    expect(order & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(part.text()).toContain('What goals have left is still counted from done tasks')
  })

  it('says there is too little data to judge the whole scope by', async () => {
    const few = planFactComparison({
      since: '2026-12-01T09:00:00Z',
      total: planFactFigures(7),
      by_model: [{ model: 'model-a', effort: 'high', ...planFactFigures(7) }],
      by_project_kind: [projectKind('alpha', 'task', planFactFigures(7))],
    })
    const { part } = await open(() => json(few), 'ru')
    expect(part.get('[data-region="plan-fact-verdict"]').text()).toBe(
      'Данных мало: задач 7, нужно 20.',
    )
    expect(rows(part)[0]).toEqual(['total', 'Все задачи', '7', 'мало данных'])
  })

  it.each([
    [null, 'No agent has estimated a task here yet'],
    ['2026-12-01T09:00:00Z', 'No closed task with a plan yet'],
  ])('says why there is nothing to compare, first estimate %s', async (since, words) => {
    const { part } = await open(() => json(planFactComparison({ since })))
    expect(part.get('[data-region="table-empty"]').text()).toContain(words)
    expect(part.find('[data-region="plan-fact-verdict"]').exists()).toBe(false)
  })

  it('leaves the rest of the page when its read fails, and reads again on retry', async () => {
    const answers = [json({}, 500), json(compared)]
    const { page, part } = await open(() => answers.shift() ?? json({}, 500))
    expect(part.text()).toContain('Could not read the agents’ estimates.')
    expect(page.find('.volumes-estimates').exists()).toBe(true)
    await part.get('button').trigger('click')
    await flushPromises()
    expect(rows(part)).toHaveLength(6)
  })
})
