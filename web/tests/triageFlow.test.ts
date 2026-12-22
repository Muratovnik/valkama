import { nextTick, ref, shallowRef } from 'vue'

import { describe, expect, it, vi } from 'vitest'

import { useTriageFlow } from '@/widgets/work-item-inspector/utils/useTriageFlow.ts'

import type { WorkItem } from '@/shared/api/planningModel.ts'

import { stateOf, workItemFixture } from './fixtures/workItem.ts'

function card(category: 'ready' | 'triage', revision: number) {
  const item = workItemFixture('Needs a decision', revision)
  item.state = { ...stateOf(item), category }
  return item
}

async function step(change: () => void) {
  change()
  await nextTick()
}

function review(place: { position: number; total: number } | null = { position: 1, total: 3 }) {
  const writing = ref(false)
  const asking = ref(false)
  const item = shallowRef<WorkItem | null>(card('triage', 7))
  const at = ref(place)
  const decided = vi.fn()
  const { underReview } = useTriageFlow({
    item,
    decided,
    place: () => at.value,
    writing: () => writing.value,
    asking: () => asking.value,
  })
  return {
    at,
    decided,
    underReview,
    writes: () => step(() => (writing.value = true)),
    ends: () => step(() => (writing.value = false)),
    asks: () => step(() => (asking.value = true)),
    dismisses: () => step(() => (asking.value = false)),
    sends: () =>
      step(() => {
        asking.value = false
        writing.value = true
      }),
    reads: (next: WorkItem) => step(() => (item.value = next)),
  }
}

describe('a card under a triage review', () => {
  it('goes on once its write has taken it out of triage', async () => {
    const flow = review()
    await flow.writes()
    // The view drops the card as soon as the store has the decision.
    flow.at.value = null
    await flow.reads(card('ready', 8))
    expect(flow.decided).not.toHaveBeenCalled()
    await flow.ends()
    expect(flow.decided).toHaveBeenCalledOnce()
    expect(flow.underReview.value).toBe(true)
  })

  it('goes on when the answer lands after the write is done', async () => {
    const flow = review()
    await flow.writes()
    await flow.ends()
    expect(flow.decided).not.toHaveBeenCalled()
    await flow.reads(card('ready', 8))
    expect(flow.decided).toHaveBeenCalledOnce()
  })

  it('goes on from a form whose answer the card read before the form was done', async () => {
    const flow = review()
    await flow.asks()
    await flow.reads(card('ready', 8))
    expect(flow.decided).not.toHaveBeenCalled()
    await flow.sends()
    await flow.ends()
    expect(flow.decided).toHaveBeenCalledOnce()
  })

  it('stays with a form dismissed, whatever else took the card meanwhile', async () => {
    const flow = review()
    await flow.asks()
    await flow.reads(card('ready', 8))
    await flow.dismisses()
    expect(flow.decided).not.toHaveBeenCalled()
  })

  it('stays with a write that leaves the card in triage, and with a change made elsewhere', async () => {
    const flow = review()
    await flow.writes()
    await flow.reads(card('triage', 8))
    await flow.ends()
    await flow.reads(card('triage', 9))
    // An agent takes the card while the reader looks at it: the reader decided nothing.
    await flow.reads(card('ready', 10))
    expect(flow.decided).not.toHaveBeenCalled()
  })

  it('does nothing for a card no review goes through', async () => {
    const flow = review(null)
    await flow.writes()
    await flow.reads(card('ready', 8))
    await flow.ends()
    expect(flow.decided).not.toHaveBeenCalled()
  })
})
