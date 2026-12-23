/**
 * «Needs my answer» with a question of every kind: a choice of options and one question per
 * purpose the owner answers, each with the fields the server asks it with and the part of
 * `action` its kind's content reads.
 */
import { expect } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'

import type { InputRequestEntry, InputRequestField } from '@/shared/api/inputRequestModel.ts'

import { requestsRow, requestsSection, showQuestion } from './inboxPage.ts'
import { spaceRef } from './planningFixtures.ts'
import { asked, question } from './questionBackend.ts'
import { openQuestion } from './questionPage.ts'

type Request = InputRequestEntry['request']
type Purpose = NonNullable<Request['purpose']>

/** The field of the answer; `proposed` is the option the agent asks for, as the server marks it. */
const answerField = (options: string[], proposed?: string): InputRequestField => ({
  id: 'answer',
  label: 'Answer',
  type: 'choice',
  required: true,
  options: options.map((id) => ({
    id,
    label: `Server ${id}`,
    ...(id === proposed ? { recommended: true } : {}),
  })),
})
const underField = (id: string, option: string, required: boolean): InputRequestField => ({
  id,
  label: id,
  type: 'text',
  required,
  options: [],
  under: { field: 'answer', option },
})
const until = underField('until', 'later', true)
const cancels = underField('cancels', 'drop', false)
/** When the work of a goal the answer takes on starts, which only a question about a goal asks. */
const start: InputRequestField = {
  ...underField('start', 'do', false),
  type: 'choice',
  options: ['now', 'word'].map((id) => ({ id, label: `Server ${id}` })),
}
/** The findings of the group, each ticked at first, as the server offers them. */
const FINDINGS = [
  { reference: 'MAIN-311', title: 'Focus leaves after saving' },
  { reference: 'MAIN-312', title: 'The hint reads too pale' },
  { reference: 'MAIN-313', title: 'The switch has no name' },
]
const findings: InputRequestField = {
  id: 'items',
  label: 'Items in this group',
  description: 'An item left unticked leaves the group and goes back to triage.',
  type: 'multi_choice',
  required: false,
  options: FINDINGS.map(({ reference, title }) => ({
    id: reference.toLowerCase(),
    label: `${reference} · ${title}`,
    recommended: true,
  })),
}

/**
 * The server's fields of each purpose (`request_model.py`). A close an agent asks for it marks on
 * no option: the write that waits (`ACTIONS`) says so.
 */
const FIELDS: Record<Purpose, InputRequestField[]> = {
  review: [answerField(['accept', 'return'])],
  confirm: [answerField(['confirm', 'leave'])],
  return: [answerField(['do', 'later', 'drop']), until, cancels],
  goal: [answerField(['do', 'later', 'drop'], 'do'), until, cancels, start],
  task: [answerField(['do', 'later', 'out', 'drop'], 'do'), until],
  cancel: [answerField(['cancel', 'keep'], 'cancel'), underField('cancels', 'cancel', false)],
  condition: [answerField(['allow', 'keep'], 'allow')],
  consent: [answerField(['agree', 'object', 'moved_out'])],
  triage: [
    answerField(['do', 'later', 'drop'], 'do'),
    findings,
    { ...until, required: false },
    cancels,
    start,
  ],
}

/** The write a question is about, as the server reads it out: only what each kind shows. */
function action(point: string, more: Record<string, unknown> = {}) {
  return {
    id: '99999999-9999-4999-8999-999999999990',
    point,
    asked_by: 'claude (session 3c9e0000)',
    asked_at: '2026-10-24T09:00:00Z',
    reason: null,
    proposed: {},
    outcome: null,
    ...more,
  } as unknown as Request['action']
}

const ACTIONS: Partial<Record<Purpose, Request['action']>> = {
  condition: action('condition', {
    reason: 'The third channel left the goal.',
    proposed: {
      removed: [{ id: 's1', text: 'Sound is checked' }],
      rewritten: [{ id: 's2', from: 'Checked on three channels', to: 'Checked on two channels' }],
    },
  }),
  cancel: action('cancel_shared', {
    cancel_list: {
      cancels: [
        {
          reference: 'MAIN-301',
          title: 'Rail notice line',
          kind: 'task',
          state: { key: 'dev', name: 'Dev', category: 'active' },
          container_state: null,
          holder: ['codex (session 71aa0000)'],
        },
      ],
      dependents: [],
      list_token: 'token-1',
    },
    consent: [
      {
        session: 'codex (session 71aa0000)',
        answer: 'object',
        reason: 'Two thirds are done.',
        at: '2026-10-24T09:30:00Z',
      },
    ],
  }),
  triage: action('finding', {
    proposed: {
      conditions: ['Every switch says its state'],
      items: FINDINGS,
      answer: 'do',
      why: 'They all block the settings window.',
    },
    // What the question lists when asked: every task of the group. The answer's refusal lists
    // what stays after the ticked ones are cancelled, under its own token.
    cancel_list: {
      cancels: FINDINGS.map(({ reference, title }) => ({
        reference,
        title,
        kind: 'task',
        state: { key: 'triage', name: 'Triage', category: 'triage' },
        container_state: null,
        holder: [],
      })),
      dependents: [],
      list_token: 'asked-token',
    },
  }),
  confirm: action('goal_close', {
    proposed: { summary: { done: 'The adapter delivers to the tray.', next: '' } },
  }),
  goal: action('proposed_goal', {
    cancel_list: { cancels: [], dependents: [], list_token: 'token-2' },
  }),
}

const FIRST_ASKED = Date.parse('2026-10-24T10:00:00Z')
let serial = 0
/** A question of a purpose, asked later than every one made before it. */
export function ofPurpose(purpose: Purpose | null, change: Partial<Request> = {}) {
  serial += 1
  const id = `88888888-8888-4888-8888-${String(serial).padStart(12, '0')}`
  const created = new Date(FIRST_ASKED + serial * 60_000).toISOString()
  if (purpose === null) return asked({ request_id: id, created_at: created, ...change })
  return question({
    request_id: id,
    created_at: created,
    prompt: `The ${purpose} question`,
    fields: FIELDS[purpose],
    purpose,
    ...(ACTIONS[purpose] ? { action: ACTIONS[purpose] } : {}),
    ...change,
  })
}

/** One question of every kind, the choice of options first. */
export const everyKind = () => [
  ofPurpose(null),
  ...(
    ['review', 'triage', 'goal', 'task', 'condition', 'cancel', 'confirm', 'return'] as const
  ).map((purpose) => ofPurpose(purpose)),
]

/** A group the agent asks to put off until this day, or to drop, as the server marks it. */
export function groupProposing(answer: 'drop' | 'later', change: Partial<Request> = {}, day = '') {
  const entry = ofPurpose('triage', change)
  const [, ...rest] = entry.request.fields
  entry.request.fields = [answerField(['do', 'later', 'drop'], answer), ...rest]
  const { action: waiting } = entry.request
  if (waiting)
    entry.request.action = {
      ...waiting,
      proposed: { ...waiting.proposed, answer, ...(day && { until: day }) },
    }
  return entry
}

/**
 * The section open in its tab at a width, with the clock under the test's hand. `prepare` adds
 * routes of the test's own, over the backend's, before the page first asks; `press` is how the
 * rail's «Needs my answer» is pressed once the card has been left, a click by default.
 * A timing check needs the browser's own animation frames.
 */
export async function openKinds(
  page: Page,
  entries: InputRequestEntry[],
  width: number,
  {
    prepare,
    nativeClock = false,
    press = (rail) => rail.click(),
  }: {
    nativeClock?: boolean
    prepare?: () => Promise<unknown>
    press?: (rail: Locator) => Promise<unknown>
  } = {},
) {
  await page.setViewportSize({ width, height: 900 })
  if (!nativeClock) await page.clock.install()
  const opened = await openQuestion(page, entries, async () => {
    await page.route('**/api/modules/planning/search?**', (route) => {
      const query = new URL(route.request().url()).searchParams.get('q') ?? ''
      return route.fulfill({ json: searchAnswer(query) })
    })
    await prepare?.()
  })
  await page.keyboard.press('Escape')
  await expect(opened.drawer).toHaveCount(0)
  await press(requestsRow(page))
  const section = requestsSection(page)
  const record = (prompt: string) =>
    section.locator('.request-card').filter({
      has: page.locator('.request-prompt').getByText(prompt, { exact: true }),
    })
  const show = (prompt: string) => showQuestion(section, prompt)
  return { ...opened, section, record, show }
}

/** What the platform search finds for any words: an open card of the space and a closed one. */
function searchAnswer(query: string) {
  const found = (id: number, reference: string, title: string, open: boolean) => ({
    target: { space_ref: spaceRef, reference, writable: true },
    item: {
      work_item_id: `77777777-7777-4777-8777-${String(id).padStart(12, '0')}`,
      planning_space_id: '00000000-0000-4000-8000-000000000800',
      reference,
      title,
      state: { name: open ? 'Dev' : 'Done' },
      open,
      container_state: null,
      claim_ref: '',
    },
  })
  return {
    interface_version: 'valkama-planning-search',
    query,
    limit: 50,
    has_more: false,
    items: [
      found(1, 'MAIN-320', 'Tray delivery adapter', true),
      found(2, 'MAIN-321', 'A finished card', false),
    ],
    coverage: [{ space_ref: spaceRef, status: 'searched', reason: null }],
  }
}
