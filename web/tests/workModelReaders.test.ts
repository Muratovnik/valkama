/**
 * The readers of the work model the server answers: a record stands in a state or, as an
 * accepted open goal or stage, derives one; whether it holds work and whether it is open
 * are each read in one place; a link's end may be such a container; and an address names
 * a grouping and a chain's scope by the values this build knows.
 *
 * Every brief starts from the one the real server answered (`fixtures/server/card-brief.json`),
 * and every full record from the shared work item fixture; each changes only what the case
 * is about.
 */
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

import { describe, expect, it } from 'vitest'

import { chainTarget, groupingOf } from '@/pages/planning/composables/usePlanningChainScope.ts'

import { WORK_ITEM_TREE } from '@/entities/work-item/utils/workTree.ts'

import {
  linkEndStateSaid,
  validateMovedItem,
  validateWorkItemBrief,
  validateWorkItemRecord,
  workableIds,
} from '@/shared/api/planningModel.ts'
import type { WorkItemBrief } from '@/shared/api/planningModel.ts'
import { standingOf } from '@/shared/lib/standing.ts'
import type { StandingItem } from '@/shared/lib/standing.ts'

import { workItemFixture } from './fixtures/workItem.ts'

const brief = (): Record<string, unknown> =>
  JSON.parse(
    readFileSync(
      fileURLToPath(new URL('./fixtures/server/card-brief.json', import.meta.url)),
      'utf8',
    ),
  ).state.payload.work_item

/** An accepted open goal as the server says it: no state, and what it derives instead. */
const acceptedGoal = (extra: Record<string, unknown> = {}) => ({
  ...brief(),
  kind: 'goal',
  state: null,
  container_state: 'in_progress',
  acceptance: { basis: 'owner', at: '2026-01-02T03:04:05Z' },
  workable: false,
  withheld: ['goal_or_stage'],
  ...extra,
})

describe('a record of the work model', () => {
  it('reads a task in its state and an accepted open goal by what it derives', () => {
    expect(validateWorkItemBrief(brief()).state?.category).toBe('triage')
    const goal = validateWorkItemBrief(acceptedGoal())
    expect(goal).toMatchObject({ state: null, container_state: 'in_progress', open: true })
  })

  it('refuses a record with neither a state nor a derived one, and one with both', () => {
    expect(() => validateWorkItemBrief(acceptedGoal({ container_state: null }))).toThrow(
      /a state or a container state/u,
    )
    expect(() => validateWorkItemBrief({ ...brief(), container_state: 'not_started' })).toThrow(
      /a state or a container state/u,
    )
  })

  it('refuses the fields and the values the work model replaced', () => {
    const renamed = brief()
    delete renamed.workable
    expect(() => validateWorkItemBrief({ ...renamed, ready: true })).toThrow()
    expect(() => validateWorkItemBrief({ ...brief(), container: false })).toThrow()
    expect(() =>
      validateWorkItemBrief({
        ...brief(),
        state: { ...(brief().state as object), category: 'queued' },
      }),
    ).toThrow()
    expect(() => validateWorkItemBrief({ ...brief(), kind: 'former' })).toThrow()
  })

  it('takes the workable set from the server’s own word', () => {
    const items = [
      validateWorkItemBrief({ ...brief(), workable: true, withheld: [] }),
      validateWorkItemBrief({
        ...brief(),
        work_item_id: '00000000-0000-4000-8000-000000000099',
        workable: false,
        withheld: ['not_ready'],
      }),
    ]
    expect([...workableIds(items)]).toEqual([items[0].work_item_id])
  })

  it('reads why the queue withholds an item, and holds workable to it', () => {
    const reasons = ['not_ready', 'question']
    expect(
      validateWorkItemBrief({ ...brief(), withheld: reasons, workable: false }).withheld,
    ).toEqual(reasons)
    // Workable is the same rule read as one bit: nothing withheld, and only then.
    for (const [workable, withheld] of [
      [true, ['waits']],
      [false, []],
    ] as const) {
      expect(() => validateWorkItemBrief({ ...brief(), workable, withheld })).toThrow(
        /workable exactly when nothing is withheld/u,
      )
    }
    // A code this build does not know, a repeated one, and a record without the field.
    expect(() => validateWorkItemBrief({ ...brief(), withheld: ['busy'] })).toThrow()
    expect(() =>
      validateWorkItemBrief({ ...brief(), withheld: ['not_ready', 'not_ready'] }),
    ).toThrow()
    const without = brief()
    delete without.withheld
    expect(() => validateWorkItemBrief(without)).toThrow()
  })

  it('reads whose claim lapsed and a step a lapsed holder ticked', () => {
    const lapsed = {
      holder: 'codex (session s1)',
      reason: 'session-ended',
      at: '2026-01-02T03:04:05Z',
    }
    const step = {
      id: '00000000-0000-4000-8000-000000000011',
      text: 'One',
      done: true,
      claimed_by: '',
      done_by: 'codex (session s1)',
      by_previous_holder: true,
    }
    const read = validateWorkItemBrief({ ...brief(), lapsed_claim: lapsed, checklist: [step] })
    expect([read.lapsed_claim, read.checklist[0].by_previous_holder]).toEqual([lapsed, true])
    // A cause this build does not know, a field the server never sends, and records without them.
    expect(() =>
      validateWorkItemBrief({ ...brief(), lapsed_claim: { ...lapsed, reason: 'gone' } }),
    ).toThrow()
    expect(() =>
      validateWorkItemBrief({ ...brief(), lapsed_claim: { ...lapsed, session: 's1' } }),
    ).toThrow()
    const without = brief()
    delete without.lapsed_claim
    expect(() => validateWorkItemBrief(without)).toThrow()
    const unflagged: Record<string, unknown> = { ...step }
    delete unflagged.by_previous_holder
    expect(() => validateWorkItemBrief({ ...brief(), checklist: [unflagged] })).toThrow()
  })

  it('reads the cancelled items still linked to block it, which only some records carry', () => {
    const read = validateWorkItemBrief({ ...brief(), cancelled_blockers: ['MAIN-5'] })
    expect([read.cancelled_blockers, read.waits_for]).toEqual([['MAIN-5'], []])
    expect(validateWorkItemBrief(brief()).cancelled_blockers).toBeUndefined()
    expect(() => validateWorkItemBrief({ ...brief(), cancelled_blockers: ['main 5'] })).toThrow()
  })

  it('reads how many sessions wrote on a task nobody took, which only a raised one carries', () => {
    expect(validateWorkItemBrief({ ...brief(), repeats: 5 }).repeats).toBe(5)
    expect(validateWorkItemBrief(brief()).repeats).toBeUndefined()
    expect(() => validateWorkItemBrief({ ...brief(), repeats: 0 })).toThrow()
  })

  it('reads that an open task was left with its summary written, and that a claim found it so', () => {
    expect(validateWorkItemBrief({ ...brief(), left_with_summary: true }).left_with_summary).toBe(
      true,
    )
    expect(validateWorkItemBrief(brief()).left_with_summary).toBeUndefined()
    // The server leaves the field out where it does not hold.
    expect(() => validateWorkItemBrief({ ...brief(), left_with_summary: false })).toThrow()
    const started = { from: 'ready', to: 'dev', left_with_summary: true }
    const claimed = { ...workItemFixture('Taken', 1), started }
    expect(validateWorkItemRecord(claimed).started).toEqual(started)
    const requeued = { ...workItemFixture('Given back', 1), requeued: started }
    expect(() => validateWorkItemRecord(requeued)).toThrow()
  })

  it('reads what put-off work waits on, a moment, a count or both, or an item, and why it came back', () => {
    const put = {
      until: null,
      until_item: 'MAIN-5',
      until_comments: null,
      reason: 'The budget comes in January.',
      since: '2026-01-02T03:04:05Z',
      by: { author: 'user', session_id: null },
      reached_at: null,
      then: null,
      comes_back: 'triage',
      when: null,
    }
    const back = { because: 'completed', item: 'MAIN-5', at: '2026-01-02T03:04:05Z' }
    const record = { ...workItemFixture('Put off', 1), deferred: put }
    expect(validateWorkItemRecord(record).deferred?.until_item).toBe('MAIN-5')
    const came = { ...workItemFixture('Came back', 2), returned: back }
    expect(validateWorkItemRecord(came).returned).toEqual(back)
    for (const deferred of [
      { ...put, until: '2026-12-01T00:00:00Z' },
      { ...put, until_item: null },
      { ...put, until_comments: 3 },
      { ...put, until_item: null, until_comments: 0 },
      { ...put, until_item: null, until_comments: 1000 },
      { ...put, then: 'start' },
      { ...put, comes_back: 'work' },
    ]) {
      expect(() => validateWorkItemRecord({ ...record, deferred })).toThrow()
    }
    for (const deferred of [
      { ...put, until_item: null, until_comments: 3 },
      { ...put, until_item: null, until: '2026-12-01T00:00:00Z', until_comments: 999 },
    ]) {
      expect(validateWorkItemRecord({ ...record, deferred }).deferred).toEqual(deferred)
    }
    // A cause this build does not know, and a day that came with no item named.
    expect(() =>
      validateWorkItemRecord({ ...came, returned: { ...back, because: 'merged' } }),
    ).toThrow()
    expect(
      validateWorkItemRecord({ ...came, returned: { ...back, because: 'date', item: null } }),
    ).toBeTruthy()
    expect(
      validateWorkItemRecord({ ...came, returned: { ...back, because: 'comments', item: null } })
        .returned?.because,
    ).toBe('comments')
  })

  it('reads what a close brought back apart from why an item came back', () => {
    const closed = { ...workItemFixture('Closed', 3), brought_back: ['MAIN-37'] }
    expect(validateMovedItem(closed).brought_back).toEqual(['MAIN-37'])
    // `returned` is the record of an item that came back, never the list a write answers with.
    expect(() =>
      validateMovedItem({ ...workItemFixture('Closed', 3), returned: ['MAIN-37'] }),
    ).toThrow()
    expect(() =>
      validateMovedItem({ ...closed, brought_back: [{ because: 'date', item: null }] }),
    ).toThrow()
  })
})

describe('the tree of work', () => {
  it('holds work in a goal and a stage, and in no task, bug or improvement', () => {
    const holds = ['goal', 'stage', 'task', 'bug', 'improvement'].map((kind) =>
      WORK_ITEM_TREE.isContainer({ kind }),
    )
    expect(holds).toEqual([true, true, false, false, false])
  })

  it('reads openness off the record, which a container without a state still says', () => {
    const goal = validateWorkItemBrief(acceptedGoal())
    expect(WORK_ITEM_TREE.isOpen(goal)).toBe(true)
    // A closed record is closed whatever its state says of itself.
    const closed = { ...goal, open: false } satisfies Pick<WorkItemBrief, 'open'>
    expect(WORK_ITEM_TREE.isOpen(closed)).toBe(false)
  })
})

const derived = (container_state: StandingItem['container_state']): StandingItem => ({
  state: null,
  container_state,
})

describe('where an item stands', () => {
  const task = { state: { name: 'Dev', key: 'dev', category: 'active' }, container_state: null }

  it('is drawn as the state’s category, or as the state a container derives', () => {
    expect(standingOf(task)).toBe('active')
    expect(standingOf(derived('awaiting_confirmation'))).toBe('awaiting_confirmation')
  })
})

describe('a link’s end', () => {
  const said = linkEndStateSaid[0]

  it('may be an accepted open container, which names no state and is not terminal', () => {
    expect(
      said({
        state_category: null,
        is_terminal: false,
        state_unavailable: null,
        container_state: 'in_progress',
      }),
    ).toBe(true)
  })

  it('says one of a state, a derived state or why there is none', () => {
    expect(said({ state_category: 'active', is_terminal: false, state_unavailable: null })).toBe(
      true,
    )
    expect(
      said({ state_category: null, is_terminal: null, state_unavailable: 'state_missing' }),
    ).toBe(true)
    // A container end that says it might be finished, or that leaves its state unsaid.
    expect(
      said({
        state_category: null,
        is_terminal: null,
        state_unavailable: null,
        container_state: 'in_progress',
      }),
    ).toBe(false)
    expect(said({ state_category: null, is_terminal: null, state_unavailable: null })).toBe(false)
  })
})

describe('an address of the Work views', () => {
  it('groups by goal, and reads a grouping this build does not know as none', () => {
    expect(groupingOf({ group: 'goal' })).toBe('goal')
    expect(groupingOf({ group: 'former' })).toBe('none')
  })

  it('scopes a chain to the chain or the tree, and reads any other scope as a wrong link', () => {
    expect(chainTarget({ chain: 'MAIN-1', chain_scope: 'tree' })).toEqual({
      status: 'chain',
      reference: 'MAIN-1',
      scope: 'tree',
    })
    expect(chainTarget({ chain: 'MAIN-1', chain_scope: 'former' })).toEqual({
      status: 'invalid',
      reference: 'MAIN-1',
    })
  })
})
