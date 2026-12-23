import { describe, expect, it } from 'vitest'

import {
  NO_PLACE,
  questionAddress,
  readQuestionAddress,
  readRequestsRoute,
  requestsRoute,
} from '@/features/input-requests/utils/requestsAddress.ts'

import type { QuestionScope } from '@/shared/api/inputRequestApi.ts'
import { parsePlatformRoute, serializePlatformRoute } from '@/shared/api/platformRoute.ts'

import { requestEntry } from './support/inputRequests.ts'

const ENTRY = requestEntry()
const SPACE = ENTRY.target.space_ref
const PROJECT = 'demo'
const written = (...parts: Parameters<typeof requestsRoute>) =>
  readRequestsRoute(
    parsePlatformRoute(
      new URL(serializePlatformRoute(requestsRoute(...parts)), 'https://test.example'),
    ),
  )

describe('the address of «Needs my answer»', () => {
  it('names nothing while the section settles its own place', () => {
    expect(serializePlatformRoute(requestsRoute())).toBe('/modules/requests/global')
    expect(written()).toEqual({ place: NO_PLACE, scope: null })
  })

  it.each<QuestionScope | null>([
    null,
    { space: SPACE, project: null, kinds: [], labels: [] },
    { space: SPACE, project: PROJECT, kinds: ['bug'], labels: ['api', 'ui'] },
    { space: SPACE, project: null, kinds: [], labels: [], ownQuestionsOnly: true },
    { space: null, project: null, kinds: ['task'], labels: [] },
  ])('comes back from the address with the place and the scope %j', (scope) => {
    const place = { question: questionAddress(ENTRY), tab: 'accept' as const }
    expect(written(scope, place)).toEqual({ place, scope })
  })

  it('reaches a question by the store, the space, the task and its own id', () => {
    expect(readQuestionAddress(questionAddress(ENTRY))).toEqual({
      id: ENTRY.request.request_id,
      target: { space_ref: SPACE, reference: ENTRY.target.reference, writable: true },
    })
  })

  it.each([
    '',
    'TASK-7',
    `${SPACE.data_scope_id}/TASK/TASK-7`,
    `${SPACE.data_scope_id}/TASK/TASK-7/not-an-id`,
    `${questionAddress(ENTRY)}/more`,
  ])('takes %j for no question', (question) => {
    expect(readQuestionAddress(question)).toBeNull()
    expect(
      readRequestsRoute({ scope: { kind: 'global' }, state: { question, section: 'elsewhere' } }),
    ).toEqual({ place: NO_PLACE, scope: null })
  })
})
