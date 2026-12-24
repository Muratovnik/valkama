/** The file picked last owns the preview, including when the earlier request fails. */
import { defineComponent, h } from 'vue'
import { createI18n } from 'vue-i18n'

import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, expect, it, vi } from 'vitest'

import CommitChanges from '@/widgets/work-item-inspector/components/CommitChanges.vue'

import { provideDocumentOpener } from '@/entities/project-document/documentLinks.ts'

import { fetchCommit, fetchCommitFiles, fetchCommitPatch } from '@/shared/api/api.ts'
import type { CommitPatch } from '@/shared/api/api.ts'
import { resolveDocuments } from '@/shared/api/documentApi.ts'
import { messages } from '@/shared/i18n/index.ts'

import { stateOf, workItemFixture } from '../fixtures/workItem.ts'

const item = workItemFixture('Target', 1)

vi.mock('@/shared/api/api.ts', () => ({
  fetchCommit: vi.fn(),
  fetchCommitFiles: vi.fn(),
  fetchCommitPatch: vi.fn(),
}))

vi.mock('@/shared/api/documentApi.ts', async (original) => ({
  ...(await original<typeof import('@/shared/api/documentApi.ts')>()),
  resolveDocuments: vi.fn(),
}))

const say = () => {}
const changesView = (review: boolean) => () =>
  h(CommitChanges, {
    repository: 'alpha',
    hash: 'a'.repeat(40),
    item: review ? { ...item, state: { ...stateOf(item), category: 'review' } } : item,
    space: review ? 'main' : undefined,
  })

function preview(
  openFile = vi.fn(async () => true),
  openDocument = vi.fn(async () => true),
  review = false,
) {
  const host = defineComponent({
    setup() {
      provideDocumentOpener({ say, openFile, openDocument })
      return changesView(review)
    },
  })
  return mount(host, {
    attachTo: document.body,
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

it('walks file buttons without loading patches or claiming page and modified keys', async () => {
  const wrapper = preview()
  await flushPromises()
  const buttons = wrapper.get('[role="toolbar"]').findAll('button')
  expect(buttons).toHaveLength(2)
  const [a, b] = buttons
  ;(a.element as HTMLElement).focus()
  await a.trigger('keydown', { key: 'ArrowDown' })
  await flushPromises()
  expect(document.activeElement).toBe(b.element)
  expect(buttons.map((button) => button.attributes('tabindex'))).toEqual(['-1', '0'])
  await b.trigger('keydown', { key: 'PageUp' })
  await b.trigger('keydown', { key: 'ArrowUp', shiftKey: true })
  await b.trigger('keydown', { key: 'ArrowDown' })
  await flushPromises()
  expect(document.activeElement).toBe(b.element)
  await b.trigger('keydown', { key: 'Home' })
  await flushPromises()
  expect(document.activeElement).toBe(a.element)
  expect(fetchCommitPatch).toHaveBeenCalledTimes(1)
  wrapper.unmount()
})

it('opens the first file automatically and ignores a superseded response', async () => {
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
  expect(wrapper.text()).toContain('Initial commit')
  expect(wrapper.text()).toContain('aaaaaaaaaaaa')
  expect(fetchCommitPatch).toHaveBeenCalledTimes(1)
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
  expect(wrapper.get('pre').text()).toContain('bad')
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
  expect(vi.mocked(resolveDocuments).mock.calls[0]?.slice(0, 2)).toEqual([
    { project: 'alpha', exact: true },
    ['a.md'],
  ])
  const action = wrapper.get('button[aria-label^="Open working copy"]')
  expect(action.attributes('aria-label')).toContain('The file on disk may differ from this commit.')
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
  expect(rows[1].get('[role="img"]').attributes('aria-label')).toBe('Removed line')
  expect(rows[2].get('[role="img"]').attributes('aria-label')).toBe('Added line')
  wrapper.unmount()
})

it('keeps each file’s reading position, selected line and draft separate', async () => {
  vi.mocked(fetchCommitPatch).mockResolvedValue(patch('@@ -1 +1 @@\n-old\n+new'))
  const wrapper = preview(undefined, undefined, true)
  await flushPromises()
  const files = wrapper.get('[role="toolbar"]')
  const buttons = files.findAll('button')
  expect(buttons).toHaveLength(2)
  await buttons[0].trigger('click')
  await flushPromises()
  const first = wrapper.get('pre')
  expect(files.element.contains(first.element)).toBe(false)
  expect(buttons[0].attributes('aria-expanded')).toBe('true')
  await first.trigger('keydown', { key: 'ArrowDown' })
  expect(wrapper.get('[data-picked]').text()).toBe('-old')
  await wrapper.get('textarea').setValue('Keep this line for the fallback')
  first.element.scrollTop = 137
  await buttons[1].trigger('click')
  await flushPromises()
  expect(buttons[0].attributes('aria-expanded')).toBe('false')
  expect(wrapper.get('pre').element.scrollTop).toBe(0)
  expect(wrapper.find('textarea').exists()).toBe(false)
  await buttons[0].trigger('click')
  await flushPromises()
  expect(wrapper.get('pre').element.scrollTop).toBe(137)
  expect(wrapper.get('[data-picked]').text()).toBe('-old')
  expect(wrapper.get('textarea').element.value).toBe('Keep this line for the fallback')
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
  await wrapper
    .findAll('button')
    .find((button) => button.text() === messages.en.platform.actions.retry)
    ?.trigger('click')
  await flushPromises()
  expect(wrapper.text()).toContain(words.limitedFiles)
  expect(wrapper.text()).toContain(words.binary)
  expect(wrapper.find('pre').exists()).toBe(false)
  wrapper.unmount()
})

it('keeps the file open when a parent version is unavailable', async () => {
  const base = 'c'.repeat(64)
  vi.mocked(fetchCommitFiles).mockResolvedValue({ files: ['file.ts'], base, truncated: false })
  vi.mocked(fetchCommitPatch).mockResolvedValue(
    patch(
      'diff --git a/file.ts b/file.ts\nindex abc..def\n--- a/file.ts\n+++ b/file.ts\n@@ -1 +1 @@\n-old\n+new',
    ),
  )
  vi.mocked(fetchCommit).mockRejectedValue(new Error('missing'))
  const wrapper = preview()
  await flushPromises()
  expect(wrapper.get('pre').text()).toBe('@@ -1 +1 @@\n-old\n+new')
  await wrapper
    .findAll('button')
    .find((button) => button.text().includes('Parent'))
    ?.trigger('click')
  await flushPromises()
  expect(fetchCommit).toHaveBeenCalledExactlyOnceWith('alpha', base)
  expect(document.body.textContent).toContain(words.versionMissing)
  expect(wrapper.get('pre').text()).toContain('+new')
  wrapper.unmount()
})
