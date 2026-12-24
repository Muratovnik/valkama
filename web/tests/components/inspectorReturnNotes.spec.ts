/** Returning work from review by the card's state: what goes with it, and what a refusal keeps. */
import { flushPromises } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'

import { addNote, noteKey, notesFor, readNotes } from '@/entities/work-item/utils/reviewNotes.ts'

import type { WorkItem } from '@/shared/api/planningModel.ts'

import { inspectorResourceRef, stateOf, workItemFixture } from '../fixtures/workItem.ts'
import {
  choose,
  DONE,
  json,
  mountInspector,
  serveWrites,
  useInspectorHarness,
} from '../support/inspectorHarness.ts'

vi.mock('@/shared/api/planningChainApi.ts', async () => {
  const { noChainModule } = await import('../support/noChain.ts')
  return noChainModule()
})

vi.mock('@/shared/api/planningApi.ts', async (load) => ({
  ...(await load<typeof import('@/shared/api/planningApi.ts')>()),
  fetchWorkItem: vi.fn(),
}))

describe('a return from review by the state of the card', () => {
  useInspectorHarness()

  it('sends the notes on lines with it, and keeps them when it is refused', async () => {
    const plain = workItemFixture('Export', 4)
    const item: WorkItem = {
      ...plain,
      state: { ...stateOf(plain), key: 'review', name: 'Review', category: 'review' },
    }
    const ready = {
      ...DONE,
      key: 'ready',
      name: 'Ready',
      category: 'ready' as const,
      is_terminal: false,
    }
    const key = noteKey(inspectorResourceRef.resource_id, item.work_item_id)
    const remark = {
      project: 'demo',
      commit: 'a'.repeat(40),
      base: '',
      path: 'src/export.ts',
      side: 'new' as const,
      start: 4,
      end: 4,
      comment: 'Name the field here',
    }
    expect(addNote(key, remark)).toBe(true)
    let refuses = true
    const writes = serveWrites({
      '/api/planning/work-item/transition': () =>
        refuses
          ? json({ error: { code: 'revision_conflict', message: 'Expected 4, found 5' } }, 409)
          : json({ ...item, state: ready, revision: 5 }),
    })
    const wrapper = mountInspector(item, {
      workflow: {
        workflow_id: 'workflow',
        name: 'Task workflow',
        initial_state_id: ready.state_id,
        states: [
          { ...stateOf(item), position: 0 },
          { ...ready, position: 1 },
        ],
        transitions: [{ from: stateOf(item).state_id, to: ready.state_id }],
      },
    })
    await flushPromises()
    const giveBack = async () => {
      await wrapper.get('.state-move-prompt .confirm-go').trigger('click')
      await flushPromises()
    }
    await choose(wrapper, 'ready')
    expect(wrapper.get('.state-move-prompt [data-note-drafts]').text()).toContain(
      'Name the field here',
    )
    // The note says what to fix, so the field may stay empty.
    await giveBack()
    expect(writes).toHaveLength(1)
    expect(readNotes(String(writes[0]?.body.reason))).toEqual({ text: '', rows: [remark] })
    expect(notesFor(key)).toEqual([remark])

    // The last note taken off leaves the focus in the field, and the field has to say why.
    await wrapper.get('.state-move-prompt [data-note-off]').trigger('click')
    await flushPromises()
    expect(document.activeElement).toBe(wrapper.get('.state-move-prompt textarea').element)
    await giveBack()
    expect(writes).toHaveLength(1)
    expect(addNote(key, remark)).toBe(true)

    refuses = false
    await wrapper.get('.state-move-prompt textarea').setValue('The date is missing')
    await giveBack()
    expect(readNotes(String(writes[1]?.body.reason))).toEqual({
      text: 'The date is missing',
      rows: [remark],
    })
    expect(Object.keys(writes[1]?.body ?? {})).not.toContain('sent')
    expect(notesFor(key)).toEqual([])
    wrapper.unmount()
  })
})
