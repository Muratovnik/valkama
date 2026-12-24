/** What was read last is held for a reader who goes back: a few answers, the longest unused first out. */
import { expect, it } from 'vitest'

import { createLastReads, forgetLastReads } from '@/shared/lib/lastReads.ts'

/** How many answers one reader goes back and forth between. */
const HELD = 24
const filled = (count: number) => {
  const reads = createLastReads<number>()
  for (let at = 0; at < count; at += 1) reads.keep(`card-${at}`, at)
  return reads
}

it('gives back the last answer kept for a key, and nothing for one never read', () => {
  const reads = createLastReads<string>()
  expect(reads.last('one')).toBeNull()
  reads.keep('one', 'first')
  reads.keep('one', 'second')
  expect(reads.last('one')).toBe('second')
  reads.forget('one')
  expect(reads.last('one')).toBeNull()
})

it('holds as many as a reader goes between, and lets the longest unused go', () => {
  const reads = filled(HELD)
  expect(reads.last('card-0')).toBe(0)
  // Looked at just now, so the next one out is the one after it.
  reads.keep('one-more', HELD)
  expect(reads.last('card-0')).toBe(0)
  expect(reads.last('card-1')).toBeNull()
  expect(reads.last('card-2')).toBe(2)
  expect(reads.last('one-more')).toBe(HELD)
})

it('forgets every answer of every kind when the page starts over', () => {
  const one = filled(1)
  const other = filled(2)
  forgetLastReads()
  expect([one.last('card-0'), other.last('card-0'), other.last('card-1')]).toEqual([
    null,
    null,
    null,
  ])
  one.keep('card-0', 5)
  expect(one.last('card-0')).toBe(5)
})
