/**
 * The Enter that saves a field: a plain Enter, and neither the Enter an input method
 * takes to pick a word (`isComposing`) nor one with a modifier.
 */
import { describe, expect, it } from 'vitest'

import { enterCommits } from '@/shared/lib/enterCommits.ts'

/** A keydown as the rule reads it: no DOM here, so the fields a browser would set. */
const press = (init: Partial<KeyboardEvent>) =>
  ({
    altKey: false,
    ctrlKey: false,
    isComposing: false,
    key: '',
    metaKey: false,
    shiftKey: false,
    ...init,
  }) as KeyboardEvent

describe('the Enter that saves a field', () => {
  it('is a plain Enter', () => {
    expect(enterCommits(press({ key: 'Enter' }))).toBe(true)
  })

  it('is not the Enter that finishes a composed word', () => {
    expect(enterCommits(press({ key: 'Enter', isComposing: true }))).toBe(false)
  })

  it.each(['ctrlKey', 'metaKey', 'altKey', 'shiftKey'] as const)(
    'is not an Enter with %s',
    (key) => {
      expect(enterCommits(press({ key: 'Enter', [key]: true }))).toBe(false)
    },
  )

  it('is no other key', () => {
    expect(enterCommits(press({ key: 'Tab' }))).toBe(false)
  })
})
