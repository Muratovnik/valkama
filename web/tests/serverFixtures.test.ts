/**
 * The real server's answers, read through the web's own strict validators. The
 * browser suite runs against mocked routes and cannot see the server drift; these
 * fixtures are what a temporary store answered through the real HTTP and MCP
 * layers (`tests/test_web_contract_fixtures.py` writes them and fails while they
 * are stale), so a key the server adds, drops or reshapes fails here.
 */

import { readdirSync } from 'node:fs'

import { describe, expect, it } from 'vitest'

import { pageDimensionOf, validateUsageAnswer } from '@/shared/api/analyticsApi.ts'
import { validateFound, validateRefusal, validateResolved } from '@/shared/api/documentApi.ts'
import { validateInputRequestDetail } from '@/shared/api/inputRequestModel.ts'
import {
  OPEN_PLACES,
  PATH_REFUSALS,
  PLAN_REASONS,
  PLAN_STATES,
} from '@/shared/api/openPlanModel.ts'
import { validateWorkItemChain } from '@/shared/api/planningChainApi.ts'
import { validateGlobalPlanningSearch } from '@/shared/api/planningGlobalSearchApi.ts'
import { validateReadModel } from '@/shared/api/planningModel.ts'
import {
  validateItemUsageAnswer,
  validateSessionUsageAnswer,
} from '@/shared/api/planningUsageApi.ts'
import {
  validatePlanningWorkItemBriefPayload,
  validatePlanningWorkItemPayload,
} from '@/shared/api/platformPlanningPayload.ts'
import { messages } from '@/shared/i18n/index.ts'
import { isStartWait } from '@/shared/lib/startWait.ts'

import { AGENT_ONLY, FIXTURE_READERS } from './support/serverFixtureReaders.ts'
import { readServerFixture, SERVER_FIXTURES } from './support/serverFixtures.ts'

const STEP_KINDS = [
  'focus-folder',
  'open-link',
  'resume-in-terminal',
  'desktop-resume',
  'open-file',
  'copy',
  'explain',
] as const

const directory = SERVER_FIXTURES
const read = readServerFixture
/** Where a record stands, in words a test can compare: in a state, or deriving one. */
const standing = (item: { container_state: string | null; state: { category?: string } | null }) =>
  item.state === null ? `derives ${item.container_state}` : `stands in ${item.state.category}`

/** The work item of a card fixture the card read answered. */
const cardItem = (name: string) => {
  const card = validatePlanningWorkItemPayload(read(name))
  if (card.state.status !== 'ready') throw new Error('the card read is not ready')
  return card.state.payload.work_item
}

/** A seat as the server writes it, but for its weekly reset: by its id, organization and UUID. */
const seat = (id: string | null, organization: string | null, uuid: string | null) => ({
  id,
  unknown: id === null,
  organization,
  account_uuid: uuid,
  shared: false,
})

describe('the server fixtures', () => {
  it('are each read by the web or named as an agent read', () => {
    const files = readdirSync(directory).filter((name) => name.endsWith('.json'))
    expect(files.toSorted()).toEqual([...Object.keys(FIXTURE_READERS), ...AGENT_ONLY].toSorted())
  })

  it.each(Object.entries(FIXTURE_READERS))(
    '%s passes the strict schema the web reads it with',
    (name, validate) => {
      expect(() => validate(read(name))).not.toThrow()
    },
  )

  it('close the same lists of an open plan as the web does', () => {
    expect(read('open-vocabulary.json')).toEqual({
      places: [...OPEN_PLACES],
      reasons: [...PLAN_REASONS],
      path_refusals: [...PATH_REFUSALS],
      states: [...PLAN_STATES],
      steps: [...STEP_KINDS],
    })
  })

  it('give every quota and commit-hook code the doctor reports a title and a detail in each language', () => {
    // Read from the server's source, so a code the server adds fails here until it has words.
    const { commit, quota } = read('doctor-vocabulary.json') as {
      commit: string[]
      quota: string[]
    }
    expect(quota.length).toBeGreaterThan(0)
    expect(commit.length).toBeGreaterThan(0)
    const missing = (['en', 'ru'] as const).flatMap((locale) => {
      const findings: Record<string, { detail?: unknown; title?: unknown } | undefined> =
        messages[locale].health.finding
      return [...quota, ...commit]
        .filter((code) => {
          const words = findings[code]
          return typeof words?.title !== 'string' || typeof words.detail !== 'string'
        })
        .map((code) => `${locale}: ${code}`)
    })
    expect(missing).toEqual([])
  })

  it('name in both languages each count a commit-records code reports', () => {
    const counted: Record<string, string[]> = {
      'commit-records-current': ['{waiting}'],
      'commit-records-waiting': ['{count}', '{oldest}'],
      'commit-records-rejected': ['{rejected}', '{paths}'],
      'commit-records-waiting-rejected': ['{count}', '{oldest}', '{rejected}', '{paths}'],
    }
    const missing = (['en', 'ru'] as const).flatMap((locale) => {
      const findings: Record<string, { detail?: unknown } | undefined> =
        messages[locale].health.finding
      return Object.entries(counted).flatMap(([code, placeholders]) => {
        const detail = String(findings[code]?.detail)
        return placeholders
          .filter((placeholder) => !detail.includes(placeholder))
          .map((placeholder) => `${locale}: ${code} lacks ${placeholder}`)
      })
    })
    expect(missing).toEqual([])
  })

  it('name the executor at the claim, each step and each agent of a card', () => {
    const card = validatePlanningWorkItemPayload(read('card-executors.json'))
    if (card.state.status !== 'ready') throw new Error('the card read is not ready')
    const { work_item: item } = card.state.payload
    expect(item.claim?.executor?.state).toBe('live')
    expect(item.checklist.map((step) => step.executor?.state)).toEqual(['live', 'none', 'none'])
    expect(item.agents?.map((agent) => agent.executor?.state).toSorted()).toEqual(['ended', 'live'])
  })

  it('name the item over the one read by its reference, and none over a root', () => {
    const under = validatePlanningWorkItemBriefPayload(read('card-in-goal-brief.json'))
    const root = validatePlanningWorkItemBriefPayload(read('card-brief.json'))
    if (under.state.status !== 'ready' || root.state.status !== 'ready')
      throw new Error('the brief read is not ready')
    expect(under.state.payload.work_item.parent).toBe('MAIN-4')
    expect(root.state.payload.work_item.parent).toBeNull()
    expect(cardItem('card-goal.json').parent).toBeNull()
  })

  it('name who works on a goal: its creator following it, and a holder under it', () => {
    const card = validatePlanningWorkItemPayload(read('card-goal.json'))
    if (card.state.status !== 'ready') throw new Error('the card read is not ready')
    const people = card.state.payload.work_item.participants ?? []
    expect(people.map(({ holds, follows }) => ({ holds: holds.length, follows }))).toEqual([
      { holds: 0, follows: true },
      { holds: 1, follows: false },
    ])
  })

  it('say that a goal waits for the owner’s word to start, and its task under it', () => {
    const { start_on_word: wait, withheld } = cardItem('card-on-word.json')
    const { request } = validateInputRequestDetail(read('request-on-word.json'))
    expect(wait).toEqual({
      request_id: request.request_id,
      revision: request.revision,
      since: request.created_at,
    })
    expect(withheld).toContain('start_on_word')
    expect([request.status, isStartWait(request)]).toEqual(['pending', true])
    const under = cardItem('card-under-on-word.json')
    expect(under.withheld).toContain('ancestor_start_on_word')
    // A question about work it holds back names it; the wait itself asks about nothing else.
    const { request: about } = validateInputRequestDetail(read('request-under-on-word.json'))
    expect([about.waits_on, request.waits_on]).toEqual([request.reference, undefined])
    // Any other goal says it waits for none, and a task says nothing of it.
    expect(cardItem('card-goal.json').start_on_word).toBeNull()
    expect(under.start_on_word).toBeUndefined()
  })

  it('say what put-off work waits on, and why work in triage came back', () => {
    const waiting = cardItem('card-deferred.json')
    expect([waiting.state?.category, waiting.deferred?.until, waiting.wait_outcomes]).toEqual([
      'deferred',
      null,
      undefined,
    ])
    expect(waiting.deferred?.until_item).toMatch(/^MAIN-\d+$/u)
    const back = cardItem('card-returned.json')
    expect([back.state?.category, back.deferred, back.wait_outcomes?.length]).toEqual([
      'triage',
      undefined,
      1,
    ])
    expect(back.wait_outcomes?.[0]).toMatchObject({
      source: 'put_off',
      state: 'fired',
      outcome_message: { key: 'put_off_item', values: { how: 'deleted' } },
    })
    expect(back.events.at(-1)?.action).toBe('returned')
  })

  it('list the watches waiting on a card, and record the ends of the others', () => {
    const watched = cardItem('card-watched.json')
    expect(watched.watches?.map(({ on, action, state }) => [on, action, state])).toEqual([
      ['silence', 'to_triage', 'waiting'],
    ])
    expect(
      watched.events
        .filter(({ action }) => action.startsWith('watch_'))
        .map(({ action }) => action),
    ).toEqual(['watch_set', 'watch_set', 'watch_set', 'watch_cancelled', 'watch_fired'])
  })

  it('name what a ready card its holder left waits for, and the answer that gave one back', () => {
    const left = cardItem('card-left-waiting.json')
    expect([left.workable, left.withheld]).toEqual([false, ['watch']])
    expect(left.awaited?.map(({ condition_message }) => condition_message)).toEqual([
      { key: 'signal', values: { signal: 'key-came' } },
    ])
    const answered = cardItem('card-answered.json')
    expect([answered.state?.category, answered.blocked_before]).toEqual(['ready', 'No licence.'])
    expect(answered.wait_outcomes?.[0]).toMatchObject({
      source: 'question',
      state: 'fired',
      outcome_message: { key: 'owner_answered', values: { status: 'answered' } },
    })
  })

  it('say what work put off until new comments waits for, and that they came', () => {
    const { deferred } = cardItem('card-deferred-comments.json')
    expect([deferred?.until_item, deferred?.until_comments]).toEqual([null, 2])
    const [came] = cardItem('card-returned-comments.json').wait_outcomes ?? []
    expect(came?.outcome_message).toEqual({ key: 'put_off_comments', values: { comments: 1 } })
  })

  it('read a task converted into a goal as the goal it became', () => {
    const goal = cardItem('card-converted.json')
    expect([goal.kind, goal.state, goal.container_state, goal.labels]).toEqual([
      'goal',
      null,
      'in_progress',
      ['bug'],
    ])
    expect(goal.checklist.map((step) => [step.text, step.done])).toEqual([
      ['Found', true],
      ['Fix', false],
    ])
    expect(goal.events.at(-1)?.detail).toMatch(/^bug -> goal; leftover MAIN-\d+: 0 steps$/u)
  })

  it('carry what a path in a text can come to', () => {
    const { paths } = validateResolved(read('documents-resolve.json'))
    expect(paths.map((answer) => answer.status)).toEqual([
      'file',
      'file',
      'directory',
      'missing',
      'refused',
      'refused',
    ])
    expect(validateResolved(read('documents-resolve-unbound.json')).paths[0]?.status).toBe(
      'space_unbound',
    )
    expect(validateRefusal(read('documents-refused.json')).code).toBe('project_unknown')
    expect(validateFound(read('documents-search.json')).documents).toEqual([
      { path: 'docs/plan.md', line: 0, text: '' },
    ])
  })

  it('say beside each cost how many tokens it leaves out', () => {
    // The fixture's model with no price spent 50 input and 7 output tokens on the item.
    const usage = validateItemUsageAnswer(read('usage-item.json'))
    expect(usage.unpriced_models).toEqual(['claude-unknown-9'])
    expect(usage.unpriced_tokens).toBe(57)
    expect(usage.by_item.map((line) => line.unpriced_tokens)).toEqual([57])
    expect(
      validateSessionUsageAnswer(read('usage-session.json')).by_item.at(-1)?.unpriced_tokens,
    ).toBe(0)
  })

  it("give a card's sessions and its share of each account's week", () => {
    // Two sessions spent on the card and a third, which follows it, wrote to it. One stretch
    // of its work, $0.01 of $0.26, is half its seat's cost that week, which the poll put at
    // 40 %: the session's stretch the day before has no reading before it, so it takes the
    // seat of the session's next one.
    const usage = validateItemUsageAnswer(read('usage-item.json'))
    expect(usage.sessions).toBe(3)
    expect(
      usage.quota.weeks.map(({ account, seat, share, percent }) => ({
        account,
        seat,
        share,
        percent,
      })),
    ).toEqual([
      {
        account: { organization: 'org-fixture', account_uuid: 'acct-fixture' },
        seat: 'week:2026-11-16T09:00Z',
        share: 0.5,
        percent: 20,
      },
    ])
    // The rest, $0.25 of $0.26, is on no seat: the fixture's other rows name no organization.
    expect(usage.quota.unknown_share).toBeCloseTo(0.25 / 0.26, 4)
  })

  it('name the account of the work by its id, a dimension of the page', () => {
    const usage = validateUsageAnswer(read('analytics-usage-seat.json'))
    expect(usage.rows.map(({ group }) => group.seat)).toEqual([
      {
        ...seat('org-fixture/acct-fixture', 'org-fixture', 'acct-fixture'),
        weekly_reset: '1T09:00Z',
      },
      { ...seat('org-fixture/weekly:2T19:00Z', 'org-fixture', null), weekly_reset: '2T19:00Z' },
      { ...seat('org-unread/', 'org-unread', null), weekly_reset: null },
      { ...seat(null, null, null), weekly_reset: null },
    ])
    expect(pageDimensionOf(usage)).toBe('seat')
    expect(pageDimensionOf(validateUsageAnswer(read('analytics-usage.json')))).toBe('work_item')
  })

  it('carry goals and stages as the board, the chain and the finder read them', () => {
    const model = validateReadModel(read('planning-read-model.json'))
    const chain = validateWorkItemChain(read('planning-chain-tree.json'))
    const found = validateGlobalPlanningSearch(read('planning-search.json'))
    const tree = model.work_items.filter((item) => item.title.startsWith('Tree'))
    // An accepted open goal and its stages stand in no state and derive one; the rest stand in one.
    expect(
      Object.fromEntries(tree.map((item) => [item.title, `${item.kind} ${standing(item)}`])),
    ).toEqual({
      'Tree goal': 'goal derives in_progress',
      'Tree stage': 'stage derives not_started',
      'Tree nested stage': 'stage derives not_started',
      'Tree work in the nested stage': 'task stands in blocked',
      'Tree work under the stage': 'task stands in ready',
      'Tree work finished under the goal': 'task stands in completed',
      'Tree goal not accepted yet': 'goal stands in triage',
      'Tree stage not accepted yet': 'stage stands in triage',
      'Tree work under the stage not accepted': 'task stands in triage',
    })
    expect(chain.scope).toBe('tree')
    expect(chain.root.title).toBe('Tree goal')
    expect(chain.members.map((member) => member.title).toSorted()).toEqual([
      'Tree nested stage',
      'Tree stage',
      'Tree work finished under the goal',
      'Tree work in the nested stage',
      'Tree work under the stage',
    ])
    const derived = chain.members.filter((member) => member.state === null)
    expect(derived.map((member) => member.container_state)).toEqual(['not_started', 'not_started'])
    const hits = found.items.map((hit) => hit.item)
    expect(hits.find((hit) => hit.title === 'Tree goal')).toMatchObject({
      state: null,
      open: true,
      container_state: 'in_progress',
    })
  })

  it('set beside a read narrowed to an account its organization’s work on no account', () => {
    const usage = validateUsageAnswer(read('analytics-usage-account.json'))
    // The day before, another session's twenty minutes for the organization were on no account.
    expect(usage.comparison?.unplaced?.total.agent_seconds).toBe(1200)
    expect(usage.comparison?.unplaced?.rows.map(({ group }) => group.model?.id)).toEqual([
      'claude-opus-5-5',
    ])
    expect(usage.unplaced?.rows).toEqual([])
    const whole = validateUsageAnswer(read('analytics-usage.json'))
    expect([whole.unplaced, whole.comparison?.unplaced]).toEqual([null, null])
  })

  it('carry every 2.5 form the card and the question view draw', () => {
    const card = validatePlanningWorkItemPayload(read('card.json'))
    if (card.state.status !== 'ready') throw new Error('the card read is not ready')
    const { comments } = card.state.payload.work_item
    expect(comments.some((comment) => comment.reply_to !== null)).toBe(true)
    expect(comments.some((comment) => comment.reply_to_request !== null)).toBe(true)
    const { request } = validateInputRequestDetail(read('request-answered.json'))
    expect([request.answer_version, request.history.length]).toEqual([2, 1])
    expect(validateInputRequestDetail(read('request-pending.json')).request.status).toBe('pending')
    const asked = validateInputRequestDetail(read('request-session-gone.json')).request
    expect([asked.addressee === null, asked.status, asked.expired_reason]).toEqual([
      false,
      'expired',
      'session_gone',
    ])
    // A goal an agent proposes: the question carries the write that waits for the owner.
    const proposed = validateInputRequestDetail(read('request-proposed-goal.json')).request
    expect([proposed.purpose, proposed.action?.point]).toEqual(['goal', 'proposed_goal'])
    // A group of findings: the question names the tasks, and the action what was proposed.
    const group = validateInputRequestDetail(read('request-triage-group.json')).request
    expect([group.purpose, group.action?.point, group.action?.proposed.answer]).toEqual([
      'triage',
      'finding',
      'later',
    ])
    expect(group.action?.proposed.items?.length).toBe(2)
    // Options that carry writes: the chosen one's results, one write no longer applying.
    const carrying = validateInputRequestDetail(read('request-option-actions.json')).request
    expect(carrying.fields[0]?.options.map((option) => option.actions?.length)).toEqual([3, 1, 1])
    expect(carrying.option_results?.route?.map((result) => result.outcome)).toEqual([
      'carried_out',
      'inapplicable',
      'carried_out',
    ])
  })
})
