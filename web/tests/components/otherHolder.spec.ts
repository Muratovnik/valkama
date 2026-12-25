/**
 * A task somebody else holds, in the four writes that take it, or a part of it, from them: each
 * says whose it is before the press, and the press sends that the person knows (`force`), without
 * which the server refuses it.
 */
import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import DeferDialog from '@/features/work-item-closing/DeferDialog.vue'
import DividingStrip from '@/features/work-item-dividing/DividingStrip.vue'
import SplitDialog from '@/features/work-item-dividing/SplitDialog.vue'

import { deferWorkItem } from '@/shared/api/planningClosingApi.ts'
import {
  convertWorkItem,
  moveWorkItemOut,
  splitWorkItem,
} from '@/shared/api/planningDividingApi.ts'
import type { WorkItem } from '@/shared/api/planningModel.ts'
import { createAppI18n } from '@/shared/i18n/index.ts'

import { getButton, workItemFixture } from '../fixtures/workItem.ts'
import { mountOf, press } from '../support/closingDialogs.ts'

vi.mock('@/shared/api/planningClosingApi.ts', () => ({ deferWorkItem: vi.fn() }))
vi.mock('@/shared/api/planningDividingApi.ts', () => ({
  convertWorkItem: vi.fn(),
  moveWorkItemOut: vi.fn(),
  splitWorkItem: vi.fn(),
}))
vi.mock('@/shared/api/planningGlobalSearchApi.ts', () => ({
  searchGlobalPlanningWorkItems: vi.fn(),
}))

beforeEach(() => vi.resetAllMocks())

function heldBy(holder: string, state: 'live' | 'stale' | 'unconfirmed' = 'live'): WorkItem {
  const condition = {
    id: '00000000-0000-4000-8000-000000000802',
    text: 'It saves',
    done: false,
    claimed_by: '',
    done_by: '',
    by_previous_holder: false,
  }
  return {
    ...workItemFixture('Tray', 1),
    parent_id: '00000000-0000-4000-8000-000000000301',
    parent: 'QA-301',
    checklist: [condition],
    claim_ref: holder,
    claim_state: state,
    claim: {
      holder,
      state,
      session_id: null,
      agent_id: null,
      source: null,
      acquired_at: '2030-05-02T10:00:00Z',
      last_seen: null,
      expires_at: null,
    },
  }
}

const strip = (action: 'convert' | 'move-out', item: WorkItem) =>
  mount(DividingStrip, { props: { action, item }, global: { plugins: [createAppI18n('en')] } })

/** Each write as a person makes it from the card, with what its question said before the press. */
const WRITES = {
  'putting it off': async (item: WorkItem) => {
    const wrapper = mountOf(DeferDialog, { item, scope: { own: 'QA-320', space: undefined } })
    await wrapper.get('input[type="date"]').setValue('2099-01-02')
    await wrapper.get('.defer-reason textarea, .defer-reason input').setValue('After the release')
    const words = wrapper.text()
    await press(wrapper)
    return { sent: deferWorkItem, words }
  },
  'converting it': async (item: WorkItem) => {
    const wrapper = strip('convert', item)
    const words = wrapper.text()
    await getButton(wrapper, 'Turn into a stage').trigger('click')
    return { sent: convertWorkItem, words }
  },
  'moving it out': async (item: WorkItem) => {
    const wrapper = strip('move-out', item)
    const words = wrapper.text()
    await wrapper.get('textarea').setValue('Not this release')
    await getButton(wrapper, 'Move out').trigger('click')
    return { sent: moveWorkItemOut, words }
  },
  'splitting a part off': async (item: WorkItem) => {
    const wrapper = mountOf(SplitDialog, { item })
    await wrapper.get('textarea.wraps').setValue('Tray: saving')
    await wrapper.get('[role="checkbox"]').trigger('click')
    const words = wrapper.text()
    await press(wrapper)
    return { sent: splitWorkItem, words }
  },
}

describe.each(Object.entries(WRITES))('%s', (name, write) => {
  const loses =
    name === 'splitting a part off'
      ? 'Held by codex: the conditions chosen go to the new task, and they are told.'
      : 'Held by codex: the task is freed, and they are told.'

  it.each(['live', 'unconfirmed'] as const)(
    'says whose it is under a %s hold and sends that it is known',
    async (state) => {
      const { sent, words } = await write(heldBy('codex', state))
      await flushPromises()
      expect(words).toContain(loses)
      expect(sent).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ force: true }))
    },
  )

  it('says nothing of the reader’s own hold, nor of one nobody stands behind', async () => {
    for (const item of [heldBy('user'), heldBy('codex', 'stale')]) {
      const { sent, words } = await write(item)
      await flushPromises()
      expect(words).not.toContain('they are told')
      expect(sent).toHaveBeenLastCalledWith(expect.not.objectContaining({ force: true }))
    }
  })
})
