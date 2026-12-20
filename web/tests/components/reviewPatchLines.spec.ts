import { createI18n } from 'vue-i18n'

import { mount } from '@vue/test-utils'
import { expect, it } from 'vitest'

import ReviewPatchLines from '@/entities/work-item/components/ReviewPatchLines.vue'
import { noteKey, notesFor, removeNote } from '@/entities/work-item/utils/reviewNotes.ts'

import { messages } from '@/shared/i18n/index.ts'

const patch = [
  '@@ -1,2 +1,14 @@',
  ' keep',
  '-old',
  '+new',
  ...Array.from({ length: 12 }, (_, i) => `+${i + 1}`),
  '@@ -30 +42 @@',
  ' next',
].join('\n')
function mountPatch() {
  return mount(ReviewPatchLines, {
    props: {
      space: 'main',
      itemId: 'sample',
      project: 'demo',
      path: 'note.md',
      commit: 'a'.repeat(40),
      base: 'b'.repeat(40),
      patch,
    },
    attachTo: document.body,
    global: { plugins: [createI18n({ legacy: false, locale: 'en', messages })] },
  })
}

it.each([
  [2, 2, 'one side'],
  [3, 14, '12'],
  [15, 15, 'one section'],
] as const)(
  'keeps the selection and draft at %d through %d when extension fails',
  async (first, last, reason) => {
    const wrapper = mountPatch()
    const code = wrapper.get('pre')
    await wrapper.get(`[data-patch-index="${first}"]`).trigger('mouseup')
    const down = (shiftKey: boolean) => code.trigger('keydown', { key: 'ArrowDown', shiftKey })
    for (let i = first; i < last; i++) await down(true)
    await wrapper.get('textarea').setValue('Keep this')
    code.element.focus()
    await down(true)
    expect(document.activeElement).toBe(code.element)
    expect(wrapper.get('[role="status"]').text()).toContain(reason)
    const picked = () =>
      wrapper.findAll('[data-picked]').map((row) => Number(row.attributes('data-patch-index')))
    const expected = Array.from({ length: last - first + 1 }, (_, i) => first + i)
    expect(picked()).toEqual(expected)
    await down(false)
    expect(picked()).toEqual(expected)
    expect(wrapper.get('textarea').element.value).toBe('Keep this')
    await wrapper.get('textarea').setValue('')
    await down(false)
    expect(picked()).toEqual([last === 15 ? 17 : last + 1])
    wrapper.unmount()
  },
)

it('adds the note only to its original file, revision and side', async () => {
  const wrapper = mountPatch()
  await wrapper.get('[data-patch-index="2"]').trigger('mouseup')
  await wrapper.get('textarea').setValue('Keep this')
  await wrapper.get('pre').trigger('keydown', { key: 'ArrowDown', shiftKey: true })
  await wrapper.get('[data-patch-index="3"]').trigger('mouseup')
  const add = wrapper.findAll('button').find((button) => button.text() === 'Add to draft')
  await add?.trigger('click')
  const key = noteKey('main', 'sample')
  expect(notesFor(key)).toEqual([
    {
      project: 'demo',
      path: 'note.md',
      commit: 'a'.repeat(40),
      base: 'b'.repeat(40),
      side: 'old',
      start: 2,
      end: 2,
      comment: 'Keep this',
    },
  ])
  removeNote(key, 0)
  await wrapper.get('[data-patch-index="2"]').trigger('mouseup')
  await wrapper.get('textarea').setValue('Another note')
  await wrapper.setProps({ commit: 'c'.repeat(40) })
  expect(wrapper.find('textarea').exists()).toBe(false)
  await wrapper.get('[data-patch-index="3"]').trigger('mouseup')
  expect(wrapper.get('textarea').element.value).toBe('')
  wrapper.unmount()
})
