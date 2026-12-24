import { createI18n } from 'vue-i18n'

import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, expect, it, vi } from 'vitest'

import ReviewNoteBundle from '@/entities/work-item/components/ReviewNoteBundle.vue'

import { fetchCommitPatch } from '@/shared/api/api.ts'
import { fetchWorkItem } from '@/shared/api/planningApi.ts'
import { messages } from '@/shared/i18n/index.ts'

import { workItemFixture } from '../fixtures/workItem.ts'
import { requestEntry } from '../support/inputRequests.ts'

vi.mock('@/shared/api/api.ts', () => ({ fetchCommitPatch: vi.fn() }))
vi.mock('@/shared/api/planningApi.ts', () => ({ fetchWorkItem: vi.fn() }))

const row = {
  project: 'demo',
  commit: 'a'.repeat(40),
  base: 'b'.repeat(40),
  path: 'file.ts',
  side: 'old' as const,
  start: 5,
  end: 5,
  comment: '@person <script>',
}
const item = workItemFixture('Review', 8)
const commit = (hash: string) => ({
  repository: row.project,
  hash,
  display_name: null,
  subject: '',
  committed_at: null,
  session: null,
  agent: null,
  attached_by: 'manual' as const,
  label: '',
})
beforeEach(() => vi.resetAllMocks())

function mountNote(quote?: string) {
  return mount(ReviewNoteBundle, {
    props: {
      rows: [{ ...row, ...(quote === undefined ? {} : { quote }) }],
      target: requestEntry().target,
    },
    global: { plugins: [createI18n({ legacy: false, locale: 'en', messages })] },
  })
}

it('opens the exact old side even after a later ordinary attachment', async () => {
  vi.mocked(fetchWorkItem).mockResolvedValue({
    ...item,
    commits: [commit('c'.repeat(40)), commit(row.commit)],
  })
  vi.mocked(fetchCommitPatch).mockResolvedValue({
    binary: false,
    truncated: false,
    patch: '@@ -5 +5 @@\n-old\n+new',
  })
  const wrapper = mountNote()
  await flushPromises()
  expect(wrapper.text()).not.toContain(messages.en.reviewLines.historical)
  expect(fetchCommitPatch).not.toHaveBeenCalled()
  await wrapper.get('button').trigger('click')
  await flushPromises()
  expect(vi.mocked(fetchCommitPatch).mock.calls[0]?.[0]).toEqual({
    item: item.work_item_id,
    repository: row.project,
    hash: row.commit,
    file: row.path,
  })
  expect(wrapper.get('pre').text()).toBe('old')
  expect(wrapper.find('script').exists()).toBe(false)
  wrapper.unmount()
})

it('rechecks the attachment after a rewrite and keeps only the deliberately quoted old code', async () => {
  vi.mocked(fetchWorkItem)
    .mockResolvedValueOnce({ ...item, commits: [commit(row.commit)] })
    .mockResolvedValue({ ...item, commits: [commit('c'.repeat(40))] })
  const wrapper = mountNote('only this quotation')
  await flushPromises()
  await wrapper.get('button').trigger('click')
  await flushPromises()
  expect(fetchCommitPatch).not.toHaveBeenCalled()
  expect(wrapper.text()).toContain(messages.en.reviewLines.historical)
  expect(wrapper.text()).toContain(messages.en.reviewLines.unavailable)
  expect(wrapper.findAll('pre').map((pre) => pre.text())).toEqual(['only this quotation'])
  wrapper.unmount()
})

it('offers nothing to open where the commit is no longer attached', async () => {
  vi.mocked(fetchWorkItem).mockResolvedValue({ ...item, commits: [commit('c'.repeat(40))] })
  const wrapper = mountNote('only this quotation')
  await flushPromises()
  expect(wrapper.text()).toContain(messages.en.reviewLines.historical)
  expect(wrapper.find('button').exists()).toBe(false)
  wrapper.unmount()
})

it('keeps the lines a remark is on apart from the commit it was read at', () => {
  vi.mocked(fetchWorkItem).mockResolvedValue(item)
  const wrapper = mountNote()
  expect(wrapper.get('li').text()).toContain(` 5 · ${row.base.slice(0, 12)}`)
  wrapper.unmount()
})
