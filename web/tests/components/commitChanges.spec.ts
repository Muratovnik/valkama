/** The file picked last owns the preview, including when the earlier request fails. */
import { defineComponent, h } from 'vue'
import { createI18n } from 'vue-i18n'

import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, expect, it, vi } from 'vitest'

import CommitChanges from '@/widgets/work-item-inspector/components/CommitChanges.vue'

import { provideDocumentOpener } from '@/entities/project-document/documentLinks.ts'

import { fetchCommitFiles, fetchCommitPatch } from '@/shared/api/api.ts'
import type { CommitPatch } from '@/shared/api/api.ts'
import { resolveDocuments } from '@/shared/api/documentApi.ts'
import { messages } from '@/shared/i18n/index.ts'

import { workItemFixture } from '../fixtures/workItem.ts'

const item = workItemFixture('Target', 1)

vi.mock('@/shared/api/api.ts', () => ({
  fetchCommitFiles: vi.fn(),
  fetchCommitPatch: vi.fn(),
}))

vi.mock('@/shared/api/documentApi.ts', async (original) => ({
  ...(await original<typeof import('@/shared/api/documentApi.ts')>()),
  resolveDocuments: vi.fn(),
}))

const say = () => {}
const changesView = () => h(CommitChanges, { repository: 'alpha', hash: 'a'.repeat(40), item })

function preview(openFile = vi.fn(async () => true), openDocument = vi.fn(async () => true)) {
  const host = defineComponent({
    setup() {
      provideDocumentOpener({ say, openFile, openDocument })
      return changesView
    },
  })
  return mount(host, {
    global: { plugins: [createI18n({ legacy: false, locale: 'en', messages })] },
  })
}

const patch = (value: string): CommitPatch => ({ patch: value, binary: false, truncated: false })
const words = messages.en.commits

beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(resolveDocuments).mockImplementation(async (_base, paths) =>
    paths.map((path) => ({ status: 'missing', path })),
  )
  vi.mocked(fetchCommitFiles).mockResolvedValue({
    files: ['a.md', 'b.md'],
    base: '',
    truncated: false,
  })
})

it('lists files on open, loads only the chosen patch and ignores a superseded response', async () => {
  let resolve!: (answer: CommitPatch) => void
  const first = new Promise<CommitPatch>((done) => {
    resolve = done
  })
  vi.mocked(fetchCommitPatch)
    .mockReturnValueOnce(first)
    .mockResolvedValueOnce({ ...patch('+<img src="bad">'), truncated: true })
  const wrapper = preview()
  expect(fetchCommitFiles).toHaveBeenCalledTimes(1)
  await flushPromises()
  expect(wrapper.text()).toContain('Empty tree → aaaaaaaaaaaa')
  expect(fetchCommitPatch).not.toHaveBeenCalled()
  const files = wrapper.findAll('li button')
  expect(files).toHaveLength(2)
  const [a, b] = files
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

it('opens the selected file only after resolving it in this repository', async () => {
  vi.mocked(resolveDocuments).mockResolvedValue([
    { path: 'a.md', status: 'file', project: 'alpha', relative: 'a.md', markdown: false },
  ])
  vi.mocked(fetchCommitPatch).mockResolvedValue(patch('@@ -0,0 +1 @@\n+added'))
  const openFile = vi.fn(async () => true)
  const wrapper = preview(openFile)
  await flushPromises()
  expect(resolveDocuments).not.toHaveBeenCalled()
  await wrapper.get('li button').trigger('click')
  await flushPromises()
  expect(vi.mocked(resolveDocuments).mock.calls[0]?.slice(0, 2)).toEqual([
    { project: 'alpha', exact: true },
    ['a.md'],
  ])
  const action = wrapper.get('button[aria-label^="Open working copy"]')
  await action.trigger('click')
  expect(openFile).toHaveBeenCalledExactlyOnceWith({
    project: 'alpha',
    path: 'a.md',
    line: null,
    suffix: '',
  })
  wrapper.unmount()
})

it('opens working Markdown above the patch and leaves modified clicks to the browser', async () => {
  vi.mocked(resolveDocuments).mockResolvedValue([
    { path: 'a.md', status: 'file', project: 'alpha', relative: 'a.md', markdown: true },
  ])
  vi.mocked(fetchCommitPatch).mockResolvedValue(patch('@@ -0,0 +1 @@\n+added'))
  const openDocument = vi.fn(async () => true)
  const wrapper = preview(undefined, openDocument)
  await flushPromises()
  await wrapper.get('li button').trigger('click')
  await flushPromises()
  const link = wrapper.get('a[href]')
  expect(link.attributes('href')).toContain('a.md')
  await link.trigger('click', { ctrlKey: true })
  expect(openDocument).not.toHaveBeenCalled()
  await link.trigger('click')
  await flushPromises()
  expect(openDocument).toHaveBeenCalledExactlyOnceWith({
    project: 'alpha',
    path: 'a.md',
    line: null,
    suffix: '',
  })
  expect(wrapper.get('pre').text()).toContain('+added')
  wrapper.unmount()
})

it('marks only changed lines and gives their revision coordinates outside review', async () => {
  vi.mocked(fetchCommitPatch).mockResolvedValue(patch('@@ -1 +1 @@\n-old\n+new'))
  const wrapper = preview()
  await flushPromises()
  await wrapper.get('li button').trigger('click')
  await flushPromises()
  const code = wrapper.get('[role="region"][aria-label="a.md"]')
  const rows = code.findAll('[data-change]')
  expect(rows).toHaveLength(3)
  expect(rows.map((line) => [line.attributes('data-change'), line.text()])).toEqual([
    ['meta', '@@ -1 +1 @@'],
    ['removed', '-old'],
    ['added', '+new'],
  ])
  expect(rows[1].attributes('data-lines')).toBe('   1     ')
  expect(rows[2].attributes('data-lines')).toBe('        1')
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
  await flushPromises()
  expect(wrapper.text()).toContain(words.unavailable)
  await wrapper.get('button').trigger('click')
  await flushPromises()
  await wrapper.get('li button').trigger('click')
  await flushPromises()
  expect(wrapper.text()).toContain(words.limitedFiles)
  expect(wrapper.text()).toContain(words.binary)
  expect(wrapper.find('pre').exists()).toBe(false)
  wrapper.unmount()
})
