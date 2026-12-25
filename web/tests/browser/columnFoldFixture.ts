import type { Page } from '@playwright/test'

import { installBackend } from './backend.ts'
import { identity, now, planningReadModel } from './planningFixtures.ts'
import { planningReadFor } from './planningReadFixture.ts'

/** The default workflow's eight states, in its order, as a 3.0 space declares them. */
const STATES = (
  [
    ['triage', 'Triage', 'triage', false],
    ['deferred', 'Deferred', 'deferred', false],
    ['ready', 'Ready', 'ready', false],
    ['dev', 'Dev', 'active', false],
    ['review', 'Review', 'review', false],
    ['done', 'Done', 'completed', true],
    ['blocked', 'Blocked', 'blocked', false],
    ['cancelled', 'Cancelled', 'cancelled', true],
  ] as const
).map(([key, name, category, terminal], position) => ({
  state_id: identity(950 + position),
  key,
  name,
  category,
  is_terminal: terminal,
  position,
}))
const workflow = {
  ...planningReadModel.workflow,
  initial_state_id: identity(950),
  states: STATES,
  transitions: STATES.flatMap((from) =>
    STATES.filter((to) => to !== from).map((to) => ({ from: from.state_id, to: to.state_id })),
  ),
}
const stateOf = (key: string) => {
  const { state_id, name, category, is_terminal } =
    STATES.find((entry) => entry.key === key) ?? STATES[0]
  return { state_id, key, name, category, is_terminal }
}

/** A work item of the space by its number, standing in `key`, or in none when accepted. */
export function brief(
  number: number,
  title: string,
  key: string | null,
  extra: Record<string, unknown>,
) {
  const state = key === null ? null : stateOf(key)
  return {
    ...planningReadModel.work_items[1],
    work_item_id: identity(number),
    reference: `MAIN-${number}`,
    number,
    title,
    kind: 'task',
    priority: 'medium',
    claim_ref: '',
    claim_state: null,
    parent_id: null,
    state,
    open: state === null || !state.is_terminal,
    container_state: null,
    workable: false,
    withheld: ['not_ready'],
    waits_for: [],
    revision: 1,
    ...extra,
  }
}
const container = { kind: 'goal', withheld: ['goal_or_stage'] }
const accepted = { ...container, state: null, acceptance: { basis: 'owner', at: now } }
const under = (parent: number) => ({ parent_id: identity(parent) })
const ready = (withheld: string[]) => ({ workable: withheld.length === 0, withheld })

const SUMMARIZED = { left_with_summary: true }

export const GOAL = 'Carry the queue into the board'
export const STAGE = 'Mute what the queue holds back'

const space = [
  brief(601, 'A goal nobody has accepted yet', 'triage', container),
  brief(602, 'A stage put off', 'deferred', { ...container, kind: 'stage', ...under(601) }),
  brief(603, GOAL, null, { ...accepted, container_state: 'in_progress' }),
  brief(604, STAGE, null, {
    ...accepted,
    kind: 'stage',
    container_state: 'in_progress',
    ...under(603),
  }),
  brief(605, 'A closed goal', 'done', { ...container, open: false, closed_at: now }),
  brief(606, 'Work the queue gives next', 'ready', { ...ready([]), ...under(604) }),
  brief(607, 'Work that waits for the owner’s answer', 'ready', ready(['question'])),
  brief(608, 'Work in a space handed out by hand', 'ready', ready(['queue_off'])),
  brief(609, 'Work a blocker holds', 'ready', { ...ready(['waits']), waits_for: ['MAIN-610'] }),
  brief(610, 'The blocker, at work', 'dev', { ...under(604), withheld: ['not_ready', 'held'] }),
  brief(611, 'Work put off', 'deferred', {}),
  brief(612, 'Work left with its outcome written', 'ready', { ...ready([]), ...SUMMARIZED }),
  brief(613, 'Work left so that also waits for an answer', 'ready', {
    ...ready(['question']),
    ...SUMMARIZED,
  }),
]
const links = [{ from: identity(610), to: identity(609), kind: 'blocks' }]

export const WORDS = {
  en: {
    open: 'Open',
    unfold: 'Unfold Deferred',
    fold: 'Fold Deferred',
    question: 'awaits answer',
    byHand: 'by hand',
    summarized: 'Has an outcome',
    summarizedWhole:
      'The task is open, but an outcome is already written: it was done or cancelled before. Read the outcome on its card first',
    questionWhole: 'No agent will take it from the queue: it waits for your answer',
    byHandWhole:
      'No agent will take it from the queue: you hand out the work in this space yourself',
  },
  ru: {
    open: 'Открыть',
    unfold: 'Раскрыть «Отложено»',
    fold: 'Свернуть «Отложено»',
    question: 'ждёт ответа',
    byHand: 'вручную',
    summarized: 'Есть итог',
    summarizedWhole:
      'Задача открыта, но итог уже записан: раньше её делали или отменили. Сначала прочитайте итог в карточке',
    questionWhole: 'Агент не возьмёт её из очереди: она ждёт вашего ответа',
    byHandWhole: 'Агент не возьмёт её из очереди: в этом пространстве вы раздаёте работу сами',
  },
} as const

/** Moves the server was asked for, as `{reference, state}`. */
export type Move = { reference: string; state: string }

export const toggle = (page: Page, name: string) => page.getByRole('button', { name, exact: true })

export async function serve(
  page: Page,
  locale: 'en' | 'ru',
  width: number,
  {
    done = 0,
    said = () => ({}),
    work = () => space,
  }: {
    done?: number
    /** What the read says beside its items, over the one agent at work it says by default. */
    said?: () => object
    /** The items of the read, asked for at each one, so a spec moves them between reads. */
    work?: () => readonly object[]
  } = {},
): Promise<Move[]> {
  const moves: Move[] = []
  const archive = Array.from({ length: done }, (_, index) =>
    brief(
      1000 + index,
      'Check that the completed work can still be reached in the archive',
      'done',
      {
        closed_at: new Date(Date.UTC(2025, 0, 1, 0, 0, -index)).toISOString(),
      },
    ),
  )
  await page.setViewportSize({ width, height: 900 })
  await page.addInitScript((language) => localStorage.setItem('valkama-locale', language), locale)
  await installBackend(page)
  await page.route('**/api/planning?*', async (route) => {
    const response = planningReadFor(new URL(route.request().url()).searchParams)
    if (response.status === 200 && 'work_items' in response.body) {
      response.body.workflow = workflow as never
      response.body.work_items = [...work(), ...archive] as never[]
      response.body.links = links as never[]
      response.body.stale_claims = []
      Object.assign(response.body, {
        live_work: { [identity(610)]: { state: 'working' } },
        ...said(),
      })
    }
    await route.fulfill({
      status: response.status,
      contentType: 'application/json',
      body: JSON.stringify(response.body),
    })
  })
  await page.route('**/api/planning/work-item/transition', async (route) => {
    const body = route.request().postDataJSON() as { id: string; state: string }
    moves.push({ reference: body.id, state: body.state })
    await route.fulfill({
      status: 409,
      contentType: 'application/json',
      body: JSON.stringify({ error: { code: 'workflow_guard', message: 'held for the test' } }),
    })
  })
  return moves
}
