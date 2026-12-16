/** Each check belongs to the exact commit and file last read on this card. */
import { effectScope, nextTick } from 'vue'
import type { EffectScope } from 'vue'

import { Storage } from 'happy-dom'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import { useFileReview } from '@/entities/work-item/composables/useFileReview.ts'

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
type Card = ReturnType<typeof card>

let scopes: EffectScope[] = []
/** A view of a card's reading, as a component opening the card would hold it. */
function review(item: Card, space = '') {
  const scope = effectScope()
  scopes.push(scope)
  const reading = scope.run(() =>
    useFileReview(
      () => item,
      () => space,
    ),
  )
  if (!reading) throw new Error('the reading was not set up')
  return reading
}

beforeEach(() => {
  vi.stubGlobal('localStorage', new Storage())
})
afterEach(() => {
  for (const scope of scopes) scope.stop()
  scopes = []
  vi.unstubAllGlobals()
})

it('keeps a prior path reviewed, never a new change of that path or a rewritten commit', async () => {
  const old = review(card([first]))
  expect(
    old.toggle({ repository: 'alpha', hash: first, fileId: 'x', all: ['x', 'y'], partial: false }),
  ).toBe(true)
  await nextTick()
  expect(old.warning.value).toBe('incomplete')
  old.toggle({ repository: 'alpha', hash: first, fileId: 'y', all: ['x', 'y'], partial: false })
  await nextTick()
  expect(old.warning.value).toBeUndefined()
  const more = review(card([first, second]))
  expect(more.warning.value).toBe('changed')
  expect(more.fileIds.value.has('y')).toBe(true)
  expect(review(card([first, second]), 'different-store').fileIds.value.has('y')).toBe(false)
  expect(more.fileIds.value.has('x2')).toBe(false)
  expect(review({ ...card([first, second]), work_item_id: 'other' }).fileIds.value.has('y')).toBe(
    false,
  )
  more.toggle({ repository: 'alpha', hash: second, fileId: 'x2', all: ['x2'], partial: false })
  await nextTick()
  expect(more.warning.value).toBeUndefined()
  expect(review(card([second])).warning.value).toBe('changed')
})

it('cannot mark a detached patch or a partial list complete', async () => {
  const item = review(card([first]))
  expect(
    item.toggle({ repository: 'beta', hash: first, fileId: 'x', all: ['x'], partial: false }),
  ).toBe(false)
  expect(
    item.toggle({ repository: 'alpha', hash: first, fileId: 'x', all: ['x'], partial: true }),
  ).toBe(true)
  await nextTick()
  expect(item.warning.value).toBe('incomplete')
  item.toggle({ repository: 'alpha', hash: first, fileId: 'x', all: ['x'], partial: true })
  await nextTick()
  expect(item.fileIds.value.has('x')).toBe(false)
})

it('shows a mark made in another view of the card, in this window or another', async () => {
  const shown = card([first])
  const here = review(shown)
  const beside = review(shown)
  here.toggle({ repository: 'alpha', hash: first, fileId: 'x', all: ['x', 'y'], partial: false })
  await nextTick()
  expect(beside.fileIds.value.has('x')).toBe(true)

  // Another window writes the same card's reading; this window hears of it as a storage event.
  const key = `valkama:review:1:${JSON.stringify(['', 'item'])}`
  const read = JSON.stringify({
    commits: [JSON.stringify(['alpha', first])],
    files: ['y'],
    complete: [],
  })
  localStorage.setItem(key, read)
  window.dispatchEvent(
    new StorageEvent('storage', { key, newValue: read, storageArea: localStorage }),
  )
  expect([...here.fileIds.value]).toEqual(['y'])
  expect([...beside.fileIds.value]).toEqual(['y'])
})

it('reads damaged storage as no proof of reading, and keeps no mark storage refused', () => {
  const key = `valkama:review:1:${JSON.stringify(['', 'item'])}`
  localStorage.setItem(key, '{"commits": [1], "files": [], "complete": []}')
  const item = review(card([first]))
  expect(item.warning.value).toBeUndefined()
  expect(item.fileIds.value.size).toBe(0)

  localStorage.removeItem(key)
  vi.spyOn(localStorage, 'setItem').mockImplementation(() => {
    throw new Error('quota')
  })
  const refused = review(card([first]))
  expect(
    refused.toggle({ repository: 'alpha', hash: first, fileId: 'x', all: ['x'], partial: false }),
  ).toBe(false)
  expect(refused.fileIds.value.has('x')).toBe(false)
})

it('keeps another window’s mark even before the storage event arrives', () => {
  const view = review(card([first]))
  const key = `valkama:review:1:${JSON.stringify(['', 'item'])}`
  localStorage.setItem(
    key,
    JSON.stringify({
      commits: [JSON.stringify(['alpha', first])],
      files: ['x'],
      complete: [],
    }),
  )
  expect(
    view.toggle({ repository: 'alpha', hash: first, fileId: 'y', all: ['x', 'y'], partial: false }),
  ).toBe(true)
  expect([...review(card([first])).fileIds.value]).toEqual(['x', 'y'])
})
