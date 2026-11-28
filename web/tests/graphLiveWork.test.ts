/**
 * Which live work on the graph is work going on now: only a turn running on the item, which
 * makes its lines live and its frame count it. Holding, waiting and silence are not.
 */
import { describe, expect, it } from 'vitest'

import { workGoesOn } from '@/widgets/work-item-graph/utils/graphLiveWork.ts'

describe('work going on', () => {
  it('is only a turn running now, not an item held aside, a session waiting or fallen silent', () => {
    expect(workGoesOn({ state: 'working' })).toBe(true)
    expect(workGoesOn({ state: 'held' })).toBe(false)
    expect(workGoesOn({ state: 'waiting', long: false, asks: false })).toBe(false)
    expect(workGoesOn({ state: 'waiting', long: true, asks: true })).toBe(false)
    expect(workGoesOn({ state: 'quiet', quiet_since: '2026-11-02T08:00:00Z' })).toBe(false)
    expect(workGoesOn(undefined)).toBe(false)
  })
})
