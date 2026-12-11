/** Each check belongs to the exact commit and file last read on this card. */
import { Storage } from 'happy-dom'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import {
  readFileIds,
  readingWarning,
  toggleReadFile,
} from '@/entities/work-item/utils/fileReview.ts'

import type { WorkItem } from '@/shared/api/planningModel.ts'

const commit = (hash: string) => ({
  hash,
  repository: 'alpha',
  display_name: 'Alpha',
  subject: 'feat',
  committed_at: null,
  session: '',
  agent: '',
  attached_by: 'server' as const,
  label: '',
})
const first = 'a'.repeat(40)
const second = 'b'.repeat(40)
const card = (hashes: string[]) =>
  ({
    work_item_id: 'item',
    commits: hashes.map((hash) => commit(hash)),
  }) satisfies Pick<WorkItem, 'work_item_id' | 'commits'>

beforeEach(() => {
  vi.stubGlobal('localStorage', new Storage())
})
afterEach(() => vi.unstubAllGlobals())

it('keeps a prior path reviewed, never a new change of that path or a rewritten commit', () => {
  const old = card([first])
  expect(
    toggleReadFile(old, {
      repository: 'alpha',
      hash: first,
      fileId: 'x',
      all: ['x', 'y'],
      partial: false,
    }),
  ).toBe(true)
  expect(readingWarning(old)).toBe('incomplete')
  toggleReadFile(old, {
    repository: 'alpha',
    hash: first,
    fileId: 'y',
    all: ['x', 'y'],
    partial: false,
  })
  expect(readingWarning(old)).toBeUndefined()
  const more = card([first, second])
  expect(readingWarning(more)).toBe('changed')
  expect(readFileIds(more).has('y')).toBe(true)
  expect(readFileIds(more, 'different-store').has('y')).toBe(false)
  expect(readFileIds(more).has('x2')).toBe(false)
  expect(readFileIds({ ...more, work_item_id: 'other' }).has('y')).toBe(false)
  toggleReadFile(more, {
    repository: 'alpha',
    hash: second,
    fileId: 'x2',
    all: ['x2'],
    partial: false,
  })
  expect(readingWarning(more)).toBeUndefined()
  expect(readingWarning(card([second]))).toBe('changed')
})

it('cannot mark a detached patch or a partial list complete', () => {
  const item = card([first])
  expect(
    toggleReadFile(item, {
      repository: 'beta',
      hash: first,
      fileId: 'x',
      all: ['x'],
      partial: false,
    }),
  ).toBe(false)
  expect(
    toggleReadFile(item, {
      repository: 'alpha',
      hash: first,
      fileId: 'x',
      all: ['x'],
      partial: true,
    }),
  ).toBe(true)
  expect(readingWarning(item)).toBe('incomplete')
  toggleReadFile(item, { repository: 'alpha', hash: first, fileId: 'x', all: ['x'], partial: true })
  expect(readFileIds(item).has('x')).toBe(false)
})
