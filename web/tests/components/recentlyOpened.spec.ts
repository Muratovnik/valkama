/**
 * The tasks and conversations opened last, as the app keeps them on this device: what is noted
 * from the tab on show, once under its latest name, and what a list kept by another build does.
 */
import { effectScope, ref } from 'vue'

import { flushPromises } from '@vue/test-utils'
import { beforeEach, expect, it, vi } from 'vitest'

import { useRecentlyOpened } from '@/app/composables/useRecentlyOpened.ts'
import type { Entry } from '@/app/composables/workspaceEntry.ts'

import { planningTargetRoute } from '@/shared/api/planningTarget.ts'
import { useRecentStore } from '@/shared/stores/recentStore.ts'

const STORE = '11111111-1111-4111-8111-111111111111'
const KEY = 'valkama-recent'
const card = (reference: string, title: string | null) => {
  const space_ref = { data_scope_id: STORE, space_key: 'MAIN' }
  const route = planningTargetRoute({ reference, space_ref, writable: true })
  return { key: reference, kind: 'card', route, title } as unknown as Entry
}
const conversation = (session_id: string, title: string, agent_id?: string) =>
  ({
    key: session_id,
    kind: 'conversation',
    target: { session_id, client: 'claude', ...(agent_id ? { agent_id } : {}) },
    title,
  }) as unknown as Entry
const task = (reference: string, title: string) =>
  ({
    kind: 'task',
    data_scope_id: STORE,
    space_key: 'MAIN',
    reference,
    title,
  }) as const

beforeEach(() => {
  localStorage.clear()
})

it('notes what the tab on show opens, and a subagent’s page as no conversation of its own', async () => {
  const shown = ref<Entry>()
  const scope = effectScope()
  scope.run(() => useRecentlyOpened(shown))
  for (const entry of [
    card('MAIN-1', 'Export the answers'),
    conversation('chat-1', 'Quarterly report'),
    conversation('chat-1', 'Quarterly report', 'agent-7'),
    undefined,
  ]) {
    shown.value = entry
    await flushPromises()
  }
  const names = useRecentStore().entries.map(({ title }) => title)
  expect(names).toEqual(['Quarterly report', 'Export the answers'])
  scope.stop()
})

it('moves a thing opened again to the top, under the name it has now', () => {
  const recent = useRecentStore()
  recent.note(task('MAIN-1', 'Old name'))
  recent.note(task('MAIN-2', 'Second'))
  recent.note(task('MAIN-1', 'New name'))
  expect(recent.entries.map(({ title }) => title)).toEqual(['New name', 'Second'])
  // A tab names its card a moment after it opens: until then the known name stands.
  recent.note(task('MAIN-2', ''))
  expect(recent.entries.map(({ title }) => title)).toEqual(['Second', 'New name'])
})

it('keeps the latest twenty', () => {
  const recent = useRecentStore()
  for (let n = 1; n <= 23; n += 1) recent.note(task(`MAIN-${n}`, `Task ${n}`))
  expect(recent.entries).toHaveLength(20)
  expect(recent.entries.at(-1)?.title).toBe('Task 4')
})

it('leaves out what it cannot read, and keeps the rest', () => {
  const good = { ...task('MAIN-1', 'Export the answers'), at: 5 }
  localStorage.setItem(KEY, JSON.stringify([{ kind: 'page', at: 6 }, good, null, 'words']))
  expect(useRecentStore().entries).toEqual([good])
})

it('works for the length of the page where the device refuses to keep it', () => {
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw new Error('no room')
  })
  const recent = useRecentStore()
  recent.note(task('MAIN-1', 'Export the answers'))
  expect(recent.entries).toHaveLength(1)
  vi.restoreAllMocks()
})
