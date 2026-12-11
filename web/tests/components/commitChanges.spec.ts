/** The file picked last owns the preview, including when the earlier request fails. */
import { createI18n } from 'vue-i18n'

import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, expect, it, vi } from 'vitest'

import CommitChanges from '@/widgets/work-item-inspector/components/CommitChanges.vue'

import { fetchCommitFiles, fetchCommitPatch } from '@/shared/api/api.ts'
import type { CommitPatch } from '@/shared/api/api.ts'
import { messages } from '@/shared/i18n/index.ts'

import { workItemFixture } from '../fixtures/workItem.ts'

const item = workItemFixture('Target', 1)

vi.mock('@/shared/api/api.ts', () => ({
  fetchCommitFiles: vi.fn(),
  fetchCommitPatch: vi.fn(),
}))

function preview() {
  return mount(CommitChanges, {
    props: {
      repository: 'alpha',
      hash: 'a'.repeat(40),
      item,
    },
    global: { plugins: [createI18n({ legacy: false, locale: 'en', messages })] },
  })
}

const patch = (value: string): CommitPatch => ({ patch: value, binary: false, truncated: false })
const words = messages.en.commits

beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(fetchCommitFiles).mockResolvedValue({
    files: ['a.md', 'b.md'],
    base: '',
    truncated: false,
  })
})

it('loads on request and ignores a later response for the previous file', async () => {
  let resolve!: (answer: CommitPatch) => void
  const first = new Promise<CommitPatch>((done) => {
    resolve = done
  })
  vi.mocked(fetchCommitPatch)
    .mockReturnValueOnce(first)
    .mockResolvedValueOnce({ ...patch('+<img src="bad">'), truncated: true })
  const wrapper = preview()
  expect(fetchCommitFiles).not.toHaveBeenCalled()
  await wrapper.get('button').trigger('click')
  await flushPromises()
  expect(wrapper.text()).toContain('Empty tree → aaaaaaaaaaaa')
  expect(fetchCommitPatch).not.toHaveBeenCalled()
  const [a, b] = wrapper.findAll('li button')
  await a.trigger('click')
  await b.trigger('click')
  await flushPromises()
  expect(vi.mocked(fetchCommitFiles).mock.calls[0][3]).toBe(item.work_item_id)
  expect(vi.mocked(fetchCommitPatch).mock.calls[0]?.[0].item).toBe(item.work_item_id)
  expect(vi.mocked(fetchCommitPatch).mock.calls[0]?.[1].aborted).toBe(true)
  resolve(patch('+wrong'))
  await flushPromises()
  expect(wrapper.get('pre').text()).toBe('+<img src="bad">')
  expect(wrapper.find('img').exists()).toBe(false)
  expect(wrapper.text()).toContain(words.limitedPatch)
  await b.trigger('click')
  expect(wrapper.find('pre').exists()).toBe(false)
  wrapper.unmount()
})

it('can retry a failed listing and distinguishes binary files from partial results', async () => {
  vi.mocked(fetchCommitFiles)
    .mockRejectedValueOnce(new Error('unavailable'))
    .mockResolvedValueOnce({
      files: ['icon.png'],
      base: '',
      truncated: true,
    })
  vi.mocked(fetchCommitPatch).mockResolvedValueOnce({ ...patch(''), binary: true })
  const wrapper = preview()
  await wrapper.get('button').trigger('click')
  await flushPromises()
  expect(wrapper.text()).toContain(words.unavailable)
  await wrapper.findAll('button')[1].trigger('click')
  await flushPromises()
  await wrapper.get('li button').trigger('click')
  await flushPromises()
  expect(wrapper.text()).toContain(words.limitedFiles)
  expect(wrapper.text()).toContain(words.binary)
  expect(wrapper.find('pre').exists()).toBe(false)
  wrapper.unmount()
})
