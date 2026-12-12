/**
 * The chain every view is scoped to lives in the route: which keys name it, what
 * the module's manifest admits, and how the held answer follows the route.
 */
import assert from 'node:assert/strict'

import { effectScope, nextTick, ref } from 'vue'

import { afterEach, beforeEach, test, vi } from 'vitest'

import {
  branchOf,
  chainTarget,
  closedOf,
  groupingOf,
  lookAcrossScopes,
  usePlanningChainScope,
  withBranch,
  withChain,
  withClosed,
  withGrouping,
} from '@/pages/planning/composables/usePlanningChainScope.ts'
import type {
  ChainRefusal,
  ChainTarget,
} from '@/pages/planning/composables/usePlanningChainScope.ts'

import { fetchWorkItemChain } from '@/shared/api/planningChainApi.ts'
import type { WorkItemChain } from '@/shared/api/planningChainApi.ts'
import { OFFLINE_MODULE_FALLBACK } from '@/shared/api/platformModules.ts'
import { validateManifestRouteState } from '@/shared/api/platformRoute.ts'

import { emptyChain } from './fixtures/chain.ts'

/** What the module keeps in its route, as the scope composable reads it. */
type RouteState = NonNullable<Parameters<typeof chainTarget>[0]>

vi.mock('@/shared/api/planningChainApi.ts', () => ({ fetchWorkItemChain: vi.fn() }))
const fetchChain = vi.mocked(fetchWorkItemChain)

const planning = OFFLINE_MODULE_FALLBACK.find((manifest) => manifest.module_id === 'planning')

test('the planning manifest admits the chain, closed, branch and grouping keys and still refuses a key it never declared', () => {
  assert.ok(planning)
  const state = {
    view: 'kanban',
    chain: 'MAIN-12',
    chain_scope: 'tree',
    closed: true,
    group: 'goal',
    branch: 'MAIN-40',
  }
  assert.deepEqual(validateManifestRouteState(planning, state), state)
  assert.throws(
    () => validateManifestRouteState(planning, { ...state, chain_closed: true }),
    /unknown module-local state key/u,
  )
})

test('a chain is read out of every view, with the endpoint default for its scope', () => {
  assert.deepEqual(chainTarget({ view: 'graph', chain: 'MAIN-12', chain_scope: 'tree' }), {
    status: 'chain',
    reference: 'MAIN-12',
    scope: 'tree',
  })
  assert.deepEqual(chainTarget({ view: 'graph', chain: 'MAIN-12' }), {
    status: 'chain',
    reference: 'MAIN-12',
    scope: 'chain',
  })
  // The board and the list are narrowed by the same keys; it used to be the graph alone.
  for (const view of ['kanban', 'list'])
    assert.deepEqual(chainTarget({ view, chain: 'MAIN-12' }), {
      status: 'chain',
      reference: 'MAIN-12',
      scope: 'chain',
    })
  assert.deepEqual(chainTarget({ view: 'graph' }), { status: 'none' })
  assert.deepEqual(chainTarget(undefined), { status: 'none' })
})

test('a value the endpoint could never answer is invalid rather than sent', () => {
  const states: RouteState[] = [
    { view: 'graph', chain: 'not a reference' },
    { view: 'graph', chain: 'main-384' },
    { view: 'graph', chain: 384 },
    { view: 'graph', chain: 'MAIN-12', chain_scope: 'space' },
    { view: 'graph', chain_scope: 'tree' },
  ]
  for (const state of states)
    assert.equal(chainTarget(state).status, 'invalid', JSON.stringify(state))
})

test('the grouping key names a grouping a view offers, and leaves the address without it otherwise', () => {
  assert.equal(groupingOf({ view: 'kanban', group: 'goal' }), 'goal')
  assert.equal(groupingOf({ view: 'list', group: 'goal' }), 'goal')
  const ungrouped: Parameters<typeof groupingOf>[0][] = [
    { view: 'kanban' },
    { group: 'parent' },
    { group: true },
    undefined,
  ]
  for (const state of ungrouped) assert.equal(groupingOf(state), 'none', JSON.stringify(state))
  const grouped = withGrouping({ view: 'kanban', chain: 'MAIN-12' }, 'goal')
  assert.deepEqual(grouped, { view: 'kanban', chain: 'MAIN-12', group: 'goal' })
  assert.deepEqual(withGrouping(grouped, 'none'), { view: 'kanban', chain: 'MAIN-12' })
  assert.deepEqual(withGrouping({ view: 'list' }, 'goal'), { view: 'list', group: 'goal' })
})

test('only how the operator is looking goes to another scope, and only as a value it can be', () => {
  const state = {
    view: 'graph',
    group: 'goal',
    query: 'gateway',
    status: 'open',
    chain: 'MAIN-12',
    chain_scope: 'tree',
    closed: true,
    branch: 'MAIN-3',
    workable: true,
    held: true,
    cat: 'active',
    kind: 'bug',
    pri: 'high',
    labels: 'one',
    holder: 'someone',
  }
  assert.deepEqual(lookAcrossScopes(state), { view: 'graph', group: 'goal' })
  assert.deepEqual(lookAcrossScopes({ view: 'list' }), { view: 'list' })
  // The defaults, and what could name nothing, leave the address without the key.
  const looksLikeNothing: Parameters<typeof lookAcrossScopes>[0][] = [
    undefined,
    {},
    { view: 'kanban' },
    { view: 'atlas' },
    { view: 3 },
    { group: 'parent' },
    { group: true },
  ]
  for (const none of looksLikeNothing)
    assert.deepEqual(lookAcrossScopes(none), {}, JSON.stringify(none))
})

test('withChain writes both keys and removes both, leaving every other key alone', () => {
  const named = withChain({ view: 'graph', query: 'x' }, { reference: 'MAIN-12', scope: 'chain' })
  assert.deepEqual(named, { view: 'graph', query: 'x', chain: 'MAIN-12', chain_scope: 'chain' })
  assert.deepEqual(withChain(named, null), { view: 'graph', query: 'x' })
  assert.deepEqual(withChain(undefined, null), {})
})

test('the branch is a goal of the chain or the work under none, and goes with the chain', () => {
  const named = { view: 'graph', chain: 'MAIN-12', chain_scope: 'chain' }
  assert.equal(branchOf(named), null)
  const goal = withBranch(named, 'MAIN-40')
  assert.deepEqual(goal, { ...named, branch: 'MAIN-40' })
  assert.equal(branchOf(goal), 'MAIN-40')
  // The work filed under no goal has a word of its own in the address.
  const none = withBranch(named, '')
  assert.deepEqual(none, { ...named, branch: 'none' })
  assert.equal(branchOf(none), '')
  assert.deepEqual(withBranch(goal, null), named)
  // A value no branch could be is told apart from no branch at all.
  for (const value of ['main-40', 'everything', 40, true])
    assert.equal(branchOf({ ...named, branch: value }), undefined, String(value))
  // Leaving the chain, or naming another, lets the branch go with it.
  assert.deepEqual(withChain({ ...goal, closed: true }, null), { view: 'graph' })
  assert.deepEqual(withChain(goal, { reference: 'MAIN-13', scope: 'chain' }), {
    view: 'graph',
    chain: 'MAIN-13',
    chain_scope: 'chain',
  })
})

test('the closed switch is kept beside the chain, absent when off, and goes with the chain', () => {
  const named = { view: 'graph', chain: 'MAIN-12', chain_scope: 'chain' }
  // An address written before the switch was kept reads as off.
  assert.equal(closedOf(named), false)
  const shown = withClosed(named, true)
  assert.deepEqual(shown, { ...named, closed: true })
  assert.equal(closedOf(shown), true)
  for (const value of ['true', 1, false]) assert.equal(closedOf({ ...named, closed: value }), false)
  assert.deepEqual(withClosed(shown, false), named)
  // Leaving the chain, or naming another, opens it on its open part again.
  assert.deepEqual(withChain(shown, null), { view: 'graph' })
  assert.deepEqual(withChain(shown, { reference: 'MAIN-500', scope: 'chain' }), {
    view: 'graph',
    chain: 'MAIN-500',
    chain_scope: 'chain',
  })
})

/** The root id every chain here shares, which is what the space holds. */
const ROOT = emptyChain().root.work_item_id

function chainOf(reference: string, scope: 'chain' | 'tree' = 'chain'): WorkItemChain {
  return { ...emptyChain(reference), scope } as WorkItemChain
}

/**
 * The composable under a route the test moves, with every refusal recorded. The
 * space is the primary store unless `primary` says it is an attached one.
 */
function harness(initial: ChainTarget, items = [{ work_item_id: ROOT }], primary = true) {
  const target = ref<ChainTarget>(initial)
  const version = ref(0)
  const refusals: [string, ChainRefusal][] = []
  const scope = effectScope()
  const held = scope.run(() =>
    usePlanningChainScope({
      target: () => target.value,
      space: () => 'space-1',
      primary: () => primary,
      spaceItems: () => items,
      version: () => version.value,
      refused: (reference, cause) => refusals.push([reference, cause]),
    }),
  )
  assert.ok(held)
  return { held, refusals, scope, target, version }
}

async function settled() {
  await nextTick()
  await new Promise((resolve) => setTimeout(resolve, 0))
}

let active: { stop: () => void } | undefined
beforeEach(() => {
  fetchChain.mockReset()
})
afterEach(() => {
  active?.stop()
})

test('entering from the card holds its answer, so the route that follows costs no read', async () => {
  const run = harness({ status: 'none' })
  active = run.scope
  const chain = chainOf('MAIN-12')
  run.held.enter(chain)
  run.target.value = { status: 'chain', reference: 'MAIN-12', scope: 'chain' }
  await settled()
  assert.equal(fetchChain.mock.calls.length, 0)
  assert.equal(run.held.scoped.value, chain)
})

test('a route opened cold reads the chain it names, and leaving drops it', async () => {
  const chain = chainOf('MAIN-12', 'tree')
  fetchChain.mockResolvedValue(chain)
  const run = harness({ status: 'chain', reference: 'MAIN-12', scope: 'tree' })
  active = run.scope
  assert.equal(run.held.pending.value, true)
  await settled()
  assert.deepEqual(fetchChain.mock.calls[0].slice(0, 2), ['MAIN-12', 'tree'])
  assert.equal(run.held.scoped.value, chain)
  assert.equal(run.held.pending.value, false)

  run.target.value = { status: 'none' }
  await settled()
  assert.equal(run.held.scoped.value, null)
  // Leaving let the answer go, so naming the same chain again reads it again
  // instead of drawing one nothing kept current while the route was elsewhere.
  run.target.value = { status: 'chain', reference: 'MAIN-12', scope: 'tree' }
  await settled()
  assert.equal(fetchChain.mock.calls.length, 2)
  assert.equal(run.held.scoped.value, chain)
})

test('a first read that fails is held with its code, refuses nothing, and is read again on request', async () => {
  const refused = Object.assign(new Error('no work item MAIN-9999'), {
    code: 'not_found',
    status: 404,
  })
  const answer = chainOf('MAIN-9999')
  fetchChain.mockRejectedValueOnce(refused).mockResolvedValueOnce(answer)
  const run = harness({ status: 'chain', reference: 'MAIN-9999', scope: 'chain' })
  active = run.scope
  await settled()
  // Not refused: the route keeps naming the chain, so a retry or a reload can read it.
  assert.deepEqual(run.refusals, [])
  assert.deepEqual(run.held.failure.value, {
    reference: 'MAIN-9999',
    failure: { code: 'not_found', status: 404, retryable: false },
    stale: false,
  })
  assert.equal(run.held.scoped.value, null)
  assert.equal(run.held.pending.value, false)

  run.held.retry()
  // Asking again keeps the failure visible until there is a new answer.
  assert.equal(run.held.pending.value, true)
  assert.equal(run.held.failure.value?.stale, false)
  await settled()
  assert.equal(fetchChain.mock.calls.length, 2)
  assert.equal(run.held.scoped.value, answer)
  assert.equal(run.held.failure.value, null)
})

test('a failure is let go once the route stops naming the chain', async () => {
  fetchChain.mockRejectedValue(new Error('offline'))
  const run = harness({ status: 'chain', reference: 'MAIN-12', scope: 'chain' })
  active = run.scope
  await settled()
  assert.ok(run.held.failure.value)
  run.target.value = { status: 'none' }
  await settled()
  assert.equal(run.held.failure.value, null)
  // With nothing failed, a retry asks for nothing.
  run.held.retry()
  await settled()
  assert.equal(fetchChain.mock.calls.length, 1)
})

test('a malformed link is refused without a request', async () => {
  const run = harness({ status: 'invalid', reference: 'nonsense' })
  active = run.scope
  await settled()
  assert.equal(fetchChain.mock.calls.length, 0)
  assert.deepEqual(run.refusals, [['nonsense', { kind: 'invalid' }]])
})

test('a failed refresh keeps a stale chain drawn until a retry succeeds', async () => {
  const chain = chainOf('MAIN-12')
  const updated = { ...chain }
  fetchChain
    .mockResolvedValueOnce(chain)
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce(updated)
  const run = harness({ status: 'chain', reference: 'MAIN-12', scope: 'chain' })
  active = run.scope
  await settled()
  run.version.value += 1
  await settled()
  assert.equal(fetchChain.mock.calls.length, 2)
  assert.equal(run.held.scoped.value, chain)
  assert.equal(run.held.failure.value?.stale, true)
  assert.deepEqual(run.refusals, [])
  run.held.retry()
  run.held.retry()
  assert.equal(run.held.pending.value, false)
  assert.equal(run.held.failure.value?.stale, true)
  assert.equal(run.held.scoped.value, chain)
  await settled()
  assert.equal(fetchChain.mock.calls.length, 3)
  assert.equal(run.held.failure.value, null)
  assert.equal(run.held.scoped.value, updated)
})

test('a different chain in the route replaces the held one rather than keeping it', async () => {
  const first = chainOf('MAIN-12')
  const second = chainOf('MAIN-500')
  const answers: ((chain: WorkItemChain) => void)[] = []
  fetchChain
    .mockResolvedValueOnce(first)
    .mockReturnValueOnce(new Promise((resolve) => answers.push(resolve)))
  const run = harness({ status: 'chain', reference: 'MAIN-12', scope: 'chain' })
  active = run.scope
  await settled()
  assert.equal(run.held.scoped.value, first)
  run.target.value = { status: 'chain', reference: 'MAIN-500', scope: 'chain' }
  await settled()
  // The old chain is not drawn while the new one is read.
  assert.equal(run.held.scoped.value, null)
  assert.equal(run.held.pending.value, true)
  answers[0](second)
  await settled()
  assert.equal(run.held.scoped.value, second)
})

test('a chain whose root is not in this space is refused rather than drawn empty', async () => {
  fetchChain.mockResolvedValue(chainOf('OTHER-7'))
  const run = harness({ status: 'chain', reference: 'OTHER-7', scope: 'chain' }, [
    { work_item_id: '00000000-0000-4000-8000-000000000001' },
  ])
  active = run.scope
  await settled()
  assert.deepEqual(run.refusals, [['OTHER-7', { kind: 'elsewhere' }]])
  assert.equal(run.held.scoped.value, null)
})

test('a held chain is not drawn once the route stops naming it', () => {
  const run = harness({ status: 'none' })
  active = run.scope
  run.held.enter(chainOf('MAIN-12'))
  // Entered, but the route has not moved: the field is still the whole space.
  assert.equal(run.held.scoped.value, null)
})

test('a held chain is not drawn for another chain the route names, before the route is followed', () => {
  fetchChain.mockReturnValue(new Promise(() => {}))
  for (const next of [
    { status: 'chain', reference: 'MAIN-500', scope: 'chain' },
    { status: 'chain', reference: 'MAIN-12', scope: 'tree' },
  ] as const) {
    const run = harness({ status: 'none' })
    run.held.enter(chainOf('MAIN-12'))
    run.target.value = next
    // Read in the same tick, before the watcher has dropped the held answer:
    // it answers MAIN-12 as a chain, which is not what the route now names.
    assert.equal(run.held.scoped.value, null, JSON.stringify(next))
    run.scope.stop()
  }
})

test('a chain named in an attached store is refused as primary-only, with no request', async () => {
  const run = harness({ status: 'chain', reference: 'MAIN-12', scope: 'chain' }, undefined, false)
  active = run.scope
  await settled()
  // The chain endpoint reads the primary store alone, as the card says.
  assert.equal(fetchChain.mock.calls.length, 0)
  assert.deepEqual(run.refusals, [['MAIN-12', { kind: 'primary' }]])
  assert.equal(run.held.scoped.value, null)
  assert.equal(run.held.pending.value, false)
})
