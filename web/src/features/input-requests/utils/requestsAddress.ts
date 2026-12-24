/**
 * The address of «Needs my answer»: the space and project it is narrowed to are the route's own
 * scope, and its state names the rest, the tab, the question on show and the filter of tasks.
 * A question is named whole, with the store, the space and the task it stands on, so that an
 * address reaches it even when no list brings it any more, as one answered since.
 */
import type { InboxTab } from '@/features/input-requests/utils/inboxTabs.ts'

import { readWorkFilter, writeWorkFilter } from '@/entities/work-item/utils/workFilter.ts'

import type { QuestionScope } from '@/shared/api/inputRequestApi.ts'
import type { InputRequestEntry } from '@/shared/api/inputRequestModel.ts'
import { WORK_ITEM_KINDS } from '@/shared/api/planningModel.ts'
import { planningTargetSchema } from '@/shared/api/planningTarget.ts'
import type { PlanningTarget } from '@/shared/api/planningTarget.ts'
import type { PlatformRoute } from '@/shared/api/platformRoute.ts'

export const REQUESTS_MODULE = 'requests'

/** Where in «Needs my answer» the reader is: null is what the section settles for itself. */
export interface RequestsPlace {
  /** The question on show, as `questionAddress` spells it. */
  question: string | null
  tab: InboxTab | null
}
export const NO_PLACE: RequestsPlace = { question: null, tab: null }

const TABS: readonly InboxTab[] = ['answer', 'accept', 'start', 'findings', 'news', 'decided']
const REQUEST_ID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/u

export const questionAddress = ({ request, target }: InputRequestEntry) =>
  [
    target.space_ref.data_scope_id,
    target.space_ref.space_key,
    target.reference,
    request.request_id,
  ].join('/')

/** The task and the id a question's address names, or null for words that name no question. */
export function readQuestionAddress(
  address: string,
): { id: string; target: PlanningTarget } | null {
  const [data_scope_id, space_key, reference, id = '', ...rest] = address.split('/')
  const target = planningTargetSchema.safeParse({
    space_ref: { data_scope_id, space_key },
    reference,
    writable: true,
  })
  return target.success && REQUEST_ID.test(id) && !rest.length ? { id, target: target.data } : null
}

export function readRequestsRoute({ scope, state }: Pick<PlatformRoute, 'scope' | 'state'>): {
  place: RequestsPlace
  scope: QuestionScope | null
} {
  const { kind: kinds = [], labels = [] } = readWorkFilter(state)
  const space = scope.kind === 'space' ? scope.space_ref : null
  const project = scope.kind === 'space' ? (scope.project_ref?.project_id ?? null) : null
  const question = typeof state?.question === 'string' ? state.question : ''
  return {
    place: {
      question: readQuestionAddress(question) ? question : null,
      tab: TABS.find((tab) => tab === state?.section) ?? null,
    },
    // In this order: what was marked read under a scope is stored by its spelling.
    scope:
      space || kinds.length || labels.length
        ? { space, project, kinds, labels, ...(state?.own ? { ownQuestionsOnly: true } : {}) }
        : null,
  }
}

export function requestsRoute(
  scope: QuestionScope | null = null,
  { question, tab }: RequestsPlace = NO_PLACE,
): PlatformRoute {
  const tasks = writeWorkFilter(
    undefined,
    {
      text: '',
      kind: WORK_ITEM_KINDS.filter((kind) => scope?.kinds.includes(kind)),
      labels: [...(scope?.labels ?? [])],
    },
    Number.MAX_SAFE_INTEGER,
  ).state
  const state = {
    ...tasks,
    ...(scope?.ownQuestionsOnly ? { own: true } : {}),
    ...(tab ? { section: tab } : {}),
    ...(question ? { question } : {}),
  }
  const project = scope?.project ? { project_ref: { project_id: scope.project } } : {}
  return {
    module_id: REQUESTS_MODULE,
    scope: scope?.space
      ? { kind: 'space', space_ref: scope.space, ...project }
      : { kind: 'global' },
    ...(Object.keys(state).length ? { state } : {}),
  }
}
