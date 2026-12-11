import { describe, expect, it } from 'vitest'

import { patchLines, pickedLines } from '@/entities/work-item/utils/reviewLines.ts'
import {
  addNote,
  includeNotes,
  noteKey,
  notesFor,
  notesToSend,
  readNotes,
  removeNote,
  sentNotes,
  withNotes,
} from '@/entities/work-item/utils/reviewNotes.ts'

const row = {
  project: 'demo',
  commit: 'a'.repeat(40),
  base: 'b'.repeat(40),
  path: '@owner/файл.ts',
  side: 'old' as const,
  start: 5,
  end: 5,
  comment: 'Check @person',
}

describe('the original side and coordinate', () => {
  const lines = patchLines(
    '--- a/f\n+++ b/f\n@@ -4,3 +8,3 @@\n keep\n-old\n+new\n tail\n@@ -0,0 +12 @@\n+added',
  )
  it('keeps reversed selection and rejects mixed sides, headers and out-of-bounds ends', () => {
    expect(pickedLines(lines, 4, 3)).toEqual({ side: 'old', start: 4, end: 5, quote: 'keep\nold' })
    expect(pickedLines(lines, 5, 6)).toEqual({ side: 'new', start: 9, end: 10, quote: 'new\ntail' })
    for (const [first, last] of [
      [4, 5],
      [0, 0],
      [6, 8],
      [-1, 5],
      [8, 9],
      [NaN, 8],
    ] as const) {
      expect(pickedLines(lines, first, last)).toBeNull()
    }
    expect(pickedLines(lines, 8, 8)).toEqual({ side: 'new', start: 12, end: 12, quote: 'added' })
  })
  it('limits a range to twelve lines even on a single side', () => {
    const rows = patchLines(`@@ -0,0 +1,13 @@\n${'+a\n'.repeat(13)}`)
    expect(pickedLines(rows, 1, 12)?.end).toBe(12)
    expect(pickedLines(rows, 1, 13)).toBeNull()
  })
})

describe('return note draft', () => {
  it('includes only the opted-in snapshot for this space, item and review request', () => {
    const key = noteKey('space1', 'item')
    const foreign = noteKey('space2', 'item')
    expect(addNote(key, row)).toBe(true)
    expect(notesToSend(key, 'review1')).toBeNull()
    expect(notesFor(foreign)).toHaveLength(0)
    includeNotes(key, 'review1', true)
    const sent = notesToSend(key, 'review1')
    if (!sent) throw new Error('Missing opted-in snapshot')
    expect(notesToSend(key, 'review2')).toBeNull()
    expect(readNotes(withNotes('Return', sent))).toEqual({ text: 'Return', rows: [row] })
    expect(withNotes('Return', sent)).not.toContain('"quote"')
    const another = { ...row, quote: '~~~\n@owner\n<script>' }
    expect(addNote(key, another)).toBe(true)
    expect(notesToSend(key, 'review1')).toBeNull()
    sentNotes(key, sent)
    expect(notesFor(key)).toEqual([another])
    const body = withNotes('', notesFor(key))
    expect(body.split('\n')).toHaveLength(3)
    expect(readNotes(body)?.rows[0]?.quote).toBe(another.quote)
    removeNote(key, 0)
    expect(notesFor(key)).toHaveLength(0)
  })
  it('shows malformed blocks as ordinary text and refuses oversized or invalid drafts', () => {
    const key = noteKey('space', 'bad')
    expect(addNote(key, { ...row, end: 25 })).toBe(false)
    expect(addNote(key, { ...row, base: '' })).toBe(false)
    expect(addNote(key, { ...row, comment: 'x'.repeat(1201) })).toBe(false)
    expect(readNotes(withNotes('', [{ ...row, commit: 'abbrev' }]))).toBeNull()
    expect(readNotes('~~~valkama-review-v1\n{}\n~~~')).toBeNull()
    expect(readNotes(`plain text${withNotes('', [row])}`)).toBeNull()
  })
})
