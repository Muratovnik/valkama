/**
 * Questions with a purpose as the service asks them (`request_model.py`): the field `answer` with
 * the option the agent asks for recommended, `until` where a put-off names its day or card,
 * `cancels` where a cancel confirms its list, a group's findings in `items`, and the write that
 * waits (`action`) with the values its words are said from.
 */
import type { InputRequestEntry, InputRequestField } from '@/shared/api/inputRequestModel.ts'

import { requestEntry } from './inputRequests.ts'

type Request = InputRequestEntry['request']
type Purpose = Request['purpose']

const LABELS: Record<string, string> = { hold: 'hold it' }

export const answerField = (
  recommended: string | null,
  ...options: string[]
): InputRequestField => ({
  id: 'answer',
  label: 'Answer',
  type: 'choice',
  required: true,
  options: options.map((id) => ({
    id,
    label: LABELS[id] ?? `server ${id}`,
    ...(id === recommended ? { recommended: true } : {}),
  })),
})
const text = (id: string, option: string): InputRequestField => ({
  id,
  label: id,
  type: 'text',
  required: false,
  options: [],
  under: { field: 'answer', option },
})
const until = text('until', 'later')
/** When the work of `do` may start, which a question about a goal or a group asks under it. */
const start: InputRequestField = {
  ...text('start', 'do'),
  type: 'choice',
  options: ['now', 'word'].map((id) => ({ id, label: `server ${id}` })),
}
const cancels = text('cancels', 'drop')
/** The one field of the wait an accepted goal keeps on itself until the owner starts it. */
export const waitField: InputRequestField = {
  id: 'start_on_word',
  label: 'Start',
  type: 'choice',
  required: true,
  options: [{ id: 'start', label: 'Start it' }],
}
/** A group's findings, every one recommended, as the service asks them. */
export const findings: InputRequestField = {
  id: 'items',
  label: 'Items in this group',
  type: 'multi_choice',
  required: false,
  options: ['main-41', 'main-42'].map((id) => ({ id, label: id.toUpperCase(), recommended: true })),
}

/** A question of a purpose with these fields, the rest as `change` has it. */
export function asked(
  purpose: Purpose,
  fields: InputRequestField[],
  change: Partial<Request> = {},
): InputRequestEntry {
  const entry = requestEntry()
  entry.request = { ...entry.request, purpose, fields, ...change }
  return entry
}

/** The write that waits for the answer; the agent's unless it is said to be Valkama's. */
export function waitingWrite(
  point: NonNullable<Request['action']>['point'],
  proposed: NonNullable<Request['action']>['proposed'] = {},
  change: Partial<NonNullable<Request['action']>> = {},
): NonNullable<Request['action']> {
  return {
    id: '99999999-9999-4999-8999-999999999990',
    point,
    asked_by: 'claude (session 3c9e0000)',
    asked_at: '2026-10-24T09:00:00Z',
    reason: null,
    proposed,
    outcome: null,
    ...change,
  }
}

/** A group of findings an agent proposes to answer so, until this day where it names one. */
export function groupAsked(answer: 'do' | 'drop' | 'later', day?: string): InputRequestEntry {
  const fields = [answerField(answer, 'do', 'later', 'drop'), findings, until, cancels, start]
  return asked('triage', fields, {
    action: waitingWrite('finding', { answer, ...(day ? { until: day } : {}) }),
  })
}

const goalFields = (recommended: string | null) => [
  answerField(recommended, 'do', 'later', 'drop'),
  until,
  cancels,
]
const taskFields = [answerField('do', 'do', 'later', 'out', 'drop'), until]
const named = { reference: 'MAIN-12', goal: 'MAIN-3', title: 'Export it' }
const closing = { reference: 'MAIN-3', cancelled: [], moved_out: [], steps: [], hidden: 0 }
const confirmFields = [answerField(null, 'confirm', 'leave')]

const goalAsked = () =>
  asked('goal', [...goalFields('do'), start], {
    action: waitingWrite('proposed_goal'),
    prompt_message: { key: 'goal_proposed', values: { reference: 'MAIN-3', title: 'Exports' } },
  })
const goalReturned = () =>
  asked('goal', [...goalFields(null), start], {
    prompt_message: { key: 'goal_came_back', values: { reference: 'MAIN-3', title: 'Exports' } },
  })
/** A goal or a stage an agent asks to put off until this day. */
export const putOffAsked = (kind: 'goal' | 'stage', day: string) =>
  asked('goal', goalFields('later'), {
    action: waitingWrite('goal_defer', { until: day }),
    prompt_message: {
      key: 'put_off_asked',
      values: {
        reference: 'MAIN-3',
        kind,
        title: 'Exports',
        until: day,
        comments: null,
        reason: 'it waits for the release',
      },
    },
  })
const cancelAsked = (more: number) =>
  asked('cancel', [answerField('cancel', 'cancel', 'keep'), text('cancels', 'cancel')], {
    action: waitingWrite('cancel_outside', {}, more ? { cancel_list: listOf(more) } : {}),
  })
const listOf = (n: number) => ({
  cancels: Array.from({ length: n }, (_, at) => ({
    reference: `MAIN-${40 + at}`,
    title: 'Open work',
    kind: 'task',
    state: { key: 'dev', name: 'Dev', category: 'active' },
    container_state: null,
    holder: [],
  })),
  dependents: [],
  list_token: 'token',
})

/** One question of every kind the owner answers by its buttons, by what it is about. */
export const EVERY = {
  'a review': () => asked('review', [answerField(null, 'accept', 'return')]),
  'a group to do': () => groupAsked('do'),
  'a group to put off': () => groupAsked('later', '2027-02-01'),
  'a group not to do': () => groupAsked('drop'),
  'a new goal': goalAsked,
  'a goal to put off': () => putOffAsked('goal', '2027-02-01'),
  'a stage to put off': () => putOffAsked('stage', '3 comments'),
  'a goal whose time has come': goalReturned,
  'a task filed in a goal': () =>
    asked('task', taskFields, { prompt_message: { key: 'task_filed', values: named } }),
  'a task moved into a goal': () =>
    asked('task', taskFields, { prompt_message: { key: 'task_moved_in', values: named } }),
  'a task moved to a state': () =>
    asked('task', taskFields, {
      prompt_message: { key: 'task_moved_to', values: { ...named, state: 'ready' } },
    }),
  'a change of conditions': () => asked('condition', [answerField('allow', 'allow', 'keep')]),
  'a cancel of one task': () => cancelAsked(0),
  'a cancel of a goal with work under it': () => cancelAsked(3),
  'a goal an agent closes': () =>
    asked('confirm', confirmFields, {
      action: waitingWrite('goal_close', { summary: {} }),
      prompt_message: {
        key: 'confirm_agent',
        values: { ...closing, kind: 'goal', summary: 'All exported' },
      },
    }),
  'a stage Valkama asks to close': () =>
    asked('confirm', confirmFields, {
      prompt_message: { key: 'confirm_asked', values: { ...closing, kind: 'stage' } },
    }),
  'work whose time has come': () => asked('return', goalFields(null)),
} satisfies Record<string, () => InputRequestEntry>
