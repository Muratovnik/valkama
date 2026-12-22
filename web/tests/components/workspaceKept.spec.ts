/**
 * What a window keeps of its tabs over a refresh. The oracle is DESIGN.md («The workspace
 * keeps…»): every tab comes back in its place and is read when it is opened, a report is one tab
 * whatever its scope, and a record that cannot be read costs its own tab alone.
 */
import { computed, nextTick, ref } from 'vue'

import { afterEach, beforeEach, expect, it } from 'vitest'

import { conversationWindowTitle } from '@/app/composables/requestWindowTitle.ts'
import { useWorkspaceTabs } from '@/app/composables/useWorkspaceTabs.ts'

import { OFFLINE_MODULE_FALLBACK } from '@/shared/api/platformModules.ts'
import { planningWorkItemEntity } from '@/shared/api/platformPlanningRefs.ts'
import type { PlatformRoute } from '@/shared/api/platformRoute.ts'
import { stateAcrossScopes } from '@/shared/lib/routeState.ts'

import { board, item, space_ref } from '../support/workspaceTabs.ts'

const STORED = 'valkama-workspace'
const report: PlatformRoute = { module_id: 'analytics', scope: { kind: 'global' } }
const card = { ...board, entity: planningWorkItemEntity(item) }
const session_id = 'ac848f44-7286-429c-8dca-3a93aa4b34eb'

beforeEach(() => sessionStorage.clear())
afterEach(() => sessionStorage.clear())

/** A page of this window at `at`, whose server lists `modules`. */
function page(at: PlatformRoute, modules = OFFLINE_MODULE_FALLBACK) {
  const route = ref(at)
  const tabs = useWorkspaceTabs({
    route,
    write(next) {
      route.value = next
    },
    manifest: computed(() => modules.find(({ module_id }) => module_id === route.value.module_id)),
    manifests: () => modules,
    ready: ref(true),
    translate: ({ module_id }) => module_id,
  })
  return { route, ...tabs }
}
const labels = (state: ReturnType<typeof page>) => state.tabs.value.map((tab) => tab.label)

/** A board, a card on it, a report and a conversation, as the page leaves them. */
async function leave() {
  const state = page(board)
  state.route.value = card
  await nextTick()
  state.route.value = report
  await nextTick()
  state.openConversation({ session_id }, 'Check the import plan')
  await nextTick()
  return labels(state)
}

it('brings every tab back in its order, and reads the ones not opened later', async () => {
  const before = await leave()
  expect(before).toHaveLength(4)
  const state = page(report)
  expect(labels(state)).toEqual(before)
  expect(state.tabs.value.find((tab) => tab.key === state.active.value)?.kind).toBe('module')
  await nextTick()
  expect(state.tabs.value.map((tab) => tab.asleep)).toEqual([true, true, false, true])

  // A card reads its board's data, so its board wakes with it.
  state.select(state.tabs.value[1]?.key ?? '')
  await nextTick()
  expect(state.tabs.value.map((tab) => tab.asleep)).toEqual([false, false, false, true])
})

it('gives a tab opened after a refresh a number no earlier tab had', async () => {
  await leave()
  const state = page(report)
  const kept = state.tabs.value.map((tab) => tab.key)
  state.close(kept.at(-1) ?? '')
  state.openConversation({ session_id: 'another' }, 'Another')
  expect(kept).not.toContain(state.active.value)
})

it('leaves out a section the server no longer lists, and the tab nobody can read', async () => {
  await leave()
  const saved = JSON.parse(sessionStorage.getItem(STORED) ?? '') as { tabs: object[] }
  expect(saved.tabs).toHaveLength(4)
  saved.tabs[3] = { ...saved.tabs[3], content: { kind: 'conversation', target: 7 } }
  sessionStorage.setItem(STORED, JSON.stringify(saved))
  const state = page(
    board,
    OFFLINE_MODULE_FALLBACK.filter(({ module_id }) => module_id !== 'analytics'),
  )
  expect(labels(state)).toEqual(['TEAM', 'TEAM-8'])
})

it.each(['', '{', '{"tabs":[]}', 'null'])('opens the address alone over %j', (stored) => {
  sessionStorage.setItem(STORED, stored)
  expect(labels(page(board))).toEqual(['TEAM'])
})

it('shows another scope of a report in its tab, and another space’s board in a tab of its own', async () => {
  const state = page(report)
  state.rescope({ ...report, scope: { kind: 'space', space_ref } }, (next) => next)
  await nextTick()
  expect(labels(state)).toEqual(['analytics · TEAM'])

  const boards = page(board)
  const other = { ...space_ref, space_key: 'NEXT' }
  boards.rescope({ ...board, scope: { kind: 'space', space_ref: other } }, (next) => next)
  await nextTick()
  expect(labels(boards)).toContain('NEXT')
  expect(labels(boards)).toContain('TEAM')
})

it('carries to another scope only what means the same there', () => {
  const carry = stateAcrossScopes('period', 'section')
  expect(carry({ period: 'weeks4', label: 'urgent', section: 'flow' })).toEqual({
    period: 'weeks4',
    section: 'flow',
  })
  expect(carry()).toEqual({})
})

it.each([
  ['Check the import plan', 'Check the import plan'],
  ['Codex · ac848f44', 'Codex'],
  ['TEAM · Claude Code …34eb', 'TEAM'],
  ['ac848f44', 'Conversation'],
])('names the window for a conversation called %j without its session', async (title, named) => {
  const state = page(board)
  state.openConversation({ session_id }, title)
  await nextTick()
  expect(conversationWindowTitle(state.current.value, 'Conversation')).toBe(named)
})
