/**
 * A space of as many work items as a spec asks for, served in place of the
 * planning read, for the specs that measure what many rows or tiles cost and
 * how a long list behaves.
 */
import type { Page } from '@playwright/test'

import { planningReadModel } from './planningFixtures.ts'
import { spaceAnswer } from './servedAnswers.ts'

export const identity = (n: number) =>
  `00000000-0000-4000-8000-${String(5000 + n).padStart(12, '0')}`

/** A workflow of six states, as wide a board as a desktop column is narrow. */
const STATES = (
  [
    ['backlog', 'Backlog', 'triage', false],
    ['todo', 'Todo', 'ready', false],
    ['dev', 'Dev', 'active', false],
    ['review', 'Review', 'review', false],
    ['blocked', 'Blocked', 'blocked', false],
    ['done', 'Done', 'completed', true],
  ] as const
).map(([key, name, category, terminal], position) => ({
  state_id: identity(900 + position),
  key,
  name,
  category,
  is_terminal: terminal,
  position,
}))

const workflow = {
  ...planningReadModel.workflow,
  initial_state_id: STATES[0].state_id,
  states: STATES,
  transitions: STATES.slice(1).map((state, index) => ({
    from: STATES[index].state_id,
    to: state.state_id,
  })),
}

/** An item names its state without the workflow's ordering. */
export const stateOf = (index: number) => {
  const { key, name, category, is_terminal, state_id } = STATES[index % (STATES.length - 1)]
  return { key, name, category, is_terminal, state_id }
}

export function brief(number: number, state: ReturnType<typeof stateOf>, extra: object = {}) {
  return {
    ...planningReadModel.work_items[1],
    work_item_id: identity(number),
    reference: `MAIN-${number}`,
    number,
    title: `Work item ${number} with a title long enough to take two lines`,
    state,
    open: !state.is_terminal,
    kind: 'task',
    priority: 'medium',
    claim_ref: '',
    claim_state: null,
    parent_id: null,
    labels: [],
    projects: [],
    workable: false,
    checklist: [],
    revision: 1,
    ...extra,
  }
}

/**
 * Answer the planning read with these items, once `answered` settles; `states` are
 * states the workflow has after its six, for items in a state those do not cover.
 */
export async function serveSpace(
  page: Page,
  items: object[],
  links: object[] = [],
  {
    answered = Promise.resolve(),
    states = [],
  }: { answered?: Promise<void>; states?: readonly object[] } = {},
) {
  await page.route('**/api/planning?*', async (route) => {
    await answered
    await route.fulfill(
      spaceAnswer(new URL(route.request().url()).searchParams, longRead(items, links, states)),
    )
  })
}

/** What the read lays over the model: these items and links, in the workflow `states` extend. */
export const longRead = (
  items: object[],
  links: object[] = [],
  states: readonly object[] = [],
) => ({
  workflow: states.length ? { ...workflow, states: [...STATES, ...states] } : workflow,
  work_items: items,
  links,
  stale_claims: [],
})

/** Two frames with nothing left to do: every observer has answered. */
export const stillFrames = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<void>((done) => {
        requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(done, 300)))
      }),
  )

/** A state of the space's own workflow, named in a sentence. */
const CONFIRMING = {
  state_id: identity(950),
  key: 'confirming',
  name: 'Waiting for the owner to confirm',
  category: 'review',
  is_terminal: false,
}

/** Every condition met, which the column says in full. */
const MET = Array.from({ length: 24 }, (_, at) => ({
  id: identity(600 + at),
  text: `Condition ${at + 1}`,
  done: true,
  claimed_by: '',
  done_by: 'worker-a',
  by_previous_holder: false,
}))

/**
 * Words as long as a space's own: a state named in a sentence, long holders, a date of
 * last year, a long goal's path. Fixed widths chose the fit before, set for shorter words:
 * beside these the flat list of a 1280px window stood every column but two, left its title
 * a few characters and put its head on two lines.
 */
function longWords() {
  const items = [
    brief(1, stateOf(1), {
      kind: 'goal',
      title: 'A goal whose title runs on past what any title column of the list holds',
    }),
    brief(2, stateOf(2), {
      kind: 'stage',
      parent_id: identity(1),
      title: 'A stage named at length under that goal',
    }),
  ]
  for (let number = 3; number <= 10; number += 1)
    items.push(
      brief(number, stateOf(number), {
        parent_id: identity(2),
        ...(number % 2 ? { state: CONFIRMING } : {}),
        priority: number % 3 ? 'urgent' : 'high',
        claim_ref: `worker-${number} agent 0123456789abcdef (session ${identity(700 + number)})`,
        claim_state: 'live',
        checklist: MET,
        updated_at: `${new Date().getFullYear() - 1}-11-08T00:40:00Z`,
      }),
    )
  return items
}

export const serveLongList = (page: Page) =>
  serveSpace(page, longWords(), [], { states: [{ ...CONFIRMING, position: 6 }] })
