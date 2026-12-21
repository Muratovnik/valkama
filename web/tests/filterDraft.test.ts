import { nextTick, shallowRef } from 'vue'

import { expect, it, vi } from 'vitest'

import { useFilterDraft } from '@/shared/ui/useFilterDraft.ts'

it('keeps unapplied choices through searches and isolates them by scope until cancelled', async () => {
  const view = shallowRef({ text: '', labels: ['ready'], project: ['first'] })
  const scope = shallowRef('north')
  const write = vi.fn()
  const panel = useFilterDraft(
    () => view.value,
    () => scope.value,
    write,
  )
  panel.open.value = true
  panel.draft.value = { ...view.value, labels: ['waiting'] }
  panel.open.value = false
  view.value = { ...view.value, text: 'abc' }
  await nextTick()
  expect(panel.dirty.value).toBe(true)
  expect(panel.draft.value).toEqual({ text: 'abc', labels: ['waiting'], project: ['first'] })
  expect(write).not.toHaveBeenCalled()
  panel.open.value = true
  scope.value = 'south'
  view.value = { text: 'next', labels: [], project: ['second'] }
  await nextTick()
  expect(panel.open.value).toBe(false)
  expect(panel.dirty.value).toBe(false)
  expect(panel.draft.value).toEqual(view.value)
  panel.draft.value = { ...view.value, labels: ['south choice'] }
  scope.value = 'north'
  view.value = { text: 'latest', labels: ['ready'], project: ['first'] }
  await nextTick()
  expect(panel.dirty.value).toBe(true)
  expect(panel.draft.value).toEqual({ ...view.value, labels: ['waiting'] })
  panel.cancel()
  scope.value = 'south'
  view.value = { text: 'south query', labels: [], project: ['second'] }
  await nextTick()
  expect(panel.draft.value).toEqual({ ...view.value, labels: ['south choice'] })
  scope.value = 'north'
  view.value = { text: '', labels: ['ready'], project: ['first'] }
  await nextTick()
  expect(panel.dirty.value).toBe(false)
  expect(panel.draft.value).toEqual(view.value)
  expect(write).not.toHaveBeenCalled()
})

it('commits once and ignores key order when the address comes back', async () => {
  const view = shallowRef({ text: 'q', labels: ['pending'] })
  const write = vi.fn()
  const panel = useFilterDraft(
    () => view.value,
    () => '',
    write,
  )
  panel.open.value = true
  panel.draft.value = { labels: ['chosen'], text: 'q' }
  panel.apply()
  expect(write).toHaveBeenCalledExactlyOnceWith({ labels: ['chosen'], text: 'q' })
  view.value = { text: 'q', labels: ['chosen'] }
  await nextTick()
  expect(panel.dirty.value).toBe(false)
  panel.draft.value = { text: 'q', labels: ['other'] }
  panel.cancel()
  expect(panel.dirty.value).toBe(false)
  expect(write).toHaveBeenCalledTimes(1)
})
