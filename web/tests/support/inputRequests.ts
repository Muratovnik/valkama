import type { KindAnswer } from '@/features/input-requests/utils/questionRecord.ts'

import type {
  InputAnswers,
  InputRequestEntry,
  InputRequestList,
  WaitingSession,
} from '@/shared/api/inputRequestModel.ts'

/** An answer of a kind's row, named so and saying what comes of it, with what else it carries. */
export function kindAnswer(
  label: string,
  answer: InputAnswers,
  more: Partial<KindAnswer> = {},
): KindAnswer {
  const word = label.replace(/…$/u, '')
  return { answer, deed: word, effect: `${word} it is.`, label, word, ...more }
}

export function requestEntry(): InputRequestEntry {
  return {
    target: {
      space_ref: { data_scope_id: '11111111-1111-4111-8111-111111111111', space_key: 'TASK' },
      reference: 'TASK-7',
      writable: true,
    },
    request: {
      request_id: '22222222-2222-4222-8222-222222222222',
      work_item_id: '33333333-3333-4333-8333-333333333333',
      reference: 'TASK-7',
      title: 'Confirm deployment',
      kind: 'decision',
      prompt: 'Should deployment proceed?',
      fields: [{ id: 'proceed', label: 'Proceed', type: 'boolean', required: true, options: [] }],
      answers: null,
      note: null,
      own: null,
      field_notes: null,
      answer_version: 0,
      history: [],
      status: 'pending',
      author: 'operator',
      answered_by: '',
      by_person: null,
      execution_id: 'execution-7',
      session_id: 'session-7',
      addressee: null,
      expires_at: null,
      created_at: '2026-10-24T10:00:00Z',
      resolved_at: null,
      revision: 1,
      expired_reason: null,
      purpose: null,
    },
  }
}

export function requestList(items = [requestEntry()]): InputRequestList {
  const target = requestEntry().target
  return {
    interface_version: 'valkama-planning-requests',
    items,
    coverage: [
      {
        space_ref: target.space_ref,
        status: 'searched',
        reason: null,
      },
    ],
    limit: 100,
    total: items.length,
    has_more: false,
    triage_due: [],
    start_holds: [],
    waiting: waitingOf(items),
  }
}

/** What waits in a scope holding these questions and sessions, as the server adds it up. */
export function waitingOf(
  items: readonly InputRequestEntry[],
  sessions: WaitingSession[] = [],
): NonNullable<InputRequestList['waiting']> {
  const asked = items.filter((entry) => entry.request.status === 'pending')
  const accept = asked.filter((entry) => entry.request.purpose === 'review').length
  const answer = asked.length - accept + sessions.length
  return { count: answer + accept, answer, accept, sessions }
}

/** A session stopped by a question of its client, on the task of `requestEntry`. */
export function waitingSession(more: Partial<WaitingSession> = {}): WaitingSession {
  return {
    session: '77777777-7777-4777-8777-777777777777',
    client: 'claude',
    title: 'Rename the export',
    folder: 'orchard',
    reason: 'question',
    since: '2026-10-24T11:54:00Z',
    reference: 'TASK-7',
    task: 'Confirm deployment',
    space_ref: requestEntry().target.space_ref,
    ...more,
  }
}

/** Two pending questions in one source, the first asked later than the second. */
export function twoQuestions(): [InputRequestEntry, InputRequestEntry] {
  const newer = requestEntry()
  newer.request = {
    ...newer.request,
    request_id: '55555555-5555-4555-8555-555555555555',
    title: 'Newer question',
    created_at: '2026-10-24T11:00:00Z',
  }
  const older = requestEntry()
  older.request = { ...older.request, title: 'Older question' }
  return [newer, older]
}
/** The parts besides `answers` of a first answer that gave no own variant and no comment. */
export const firstAnswer = { own: {}, field_notes: {}, answer_version: 1 } as const

export const answered = (entry: InputRequestEntry, by = 'user'): InputRequestEntry => ({
  ...entry,
  request: {
    ...entry.request,
    status: 'answered',
    answers: { proceed: true },
    ...firstAnswer,
    answered_by: by,
    by_person: by === 'user',
    resolved_at: '2026-10-24T12:00:00Z',
    revision: 2,
  },
})

/** A space the listing could not read, by its key, for the reason the server gave. */
export function unavailableSource(spaceKey: string, reason: string) {
  return {
    space_ref: {
      data_scope_id: requestEntry().target.space_ref.data_scope_id,
      space_key: spaceKey,
    },
    status: 'unavailable' as const,
    reason,
  }
}
