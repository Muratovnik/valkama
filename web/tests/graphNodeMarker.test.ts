/**
 * What a card's marker says outside a chain, and what its block's fill says far out: the block
 * draws the fill and the key names it, so both read these (`graphNodeMarker.ts`).
 */
import { describe, expect, it } from 'vitest'

import { farFillOf, nodeMarkerState } from '@/widgets/work-item-graph/utils/graphNodeMarker.ts'

type Node = Parameters<typeof nodeMarkerState>[0]

const STATE_ID = '00000000-0000-4000-8000-000000000001'

const node = (
  claim_ref: string,
  open: boolean,
  category?: 'active' | 'blocked',
  work?: Node['work'],
): Node => ({
  work,
  claim_ref,
  open,
  state: category
    ? { state_id: STATE_ID, key: category, name: category, category, is_terminal: false }
    : null,
})

const held = (working: boolean) =>
  node('claude (session a)', true, 'active', { working, waits: working ? null : 'merged' })

describe("a card's marker", () => {
  it('says ready before held, and held before its state', () => {
    expect(nodeMarkerState(node('claude (session a)', true, 'active'), true)).toBe('workable')
    expect(nodeMarkerState(node('claude (session a)', true, 'blocked'), false)).toBe('claimed')
    expect(nodeMarkerState(node('', true, 'blocked'), false)).toBe('blocked')
  })

  it('says that a held task waits where the server says nobody works on it', () => {
    expect(nodeMarkerState(held(false), false)).toBe('waiting')
    expect(farFillOf('waiting', { state: 'held' })).toBeNull()
    expect(nodeMarkerState(held(true), false)).toBe('claimed')
  })

  it('says no hold for a closed item, and stands for a goal with no state', () => {
    expect(nodeMarkerState(node('claude (session a)', false, 'active'), false)).toBe('active')
    expect(nodeMarkerState(node('', true), false)).toBe('containers')
  })
})

describe("a block's fill far out", () => {
  it('says work going on whatever the marker says', () => {
    for (const marker of ['claimed', 'workable', 'blocked', 'active'] as const)
      expect(farFillOf(marker, { state: 'working' }), marker).toBe('working')
  })

  it('says a hold with no work going on only for a held card', () => {
    expect(farFillOf('claimed', null)).toBe('held')
    expect(farFillOf('claimed', { state: 'held' })).toBe('held')
    expect(farFillOf('claimed', { state: 'waiting', long: false, asks: true })).toBe('held')
  })

  it('says nothing where the marker neither holds nor has work going on', () => {
    expect(farFillOf('workable', null)).toBeNull()
    expect(farFillOf('blocked', { state: 'held' })).toBeNull()
    expect(farFillOf('active', undefined)).toBeNull()
  })
})
