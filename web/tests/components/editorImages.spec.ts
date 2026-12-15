/** Pictures belong to the draft and insertion point that requested them. */
import { defineComponent, h, ref } from 'vue'

import { flushPromises, mount } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'

import { createAppI18n } from '@/shared/i18n/index.ts'
import MarkdownEditor from '@/shared/ui/MarkdownEditor.vue'
import { provideEditorImages } from '@/shared/ui/useEditorImages.ts'

import { deferred } from '../fixtures/workItem.ts'
import { present } from '../support/present.ts'

const path = (digit: string) => `/api/images/${digit.repeat(64)}`
const picture = (name: string) =>
  new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10])], name, {
    type: 'image/png',
  })

function editing(initial = 'Before after', maxlength?: number) {
  const text = ref(initial)
  const identity = ref('first-card')
  const submitted = vi.fn()
  const calls: {
    file: File
    identity: string
    result: ReturnType<typeof deferred<{ path: string }>>
    signal: AbortSignal
  }[] = []
  const currentIdentity = () => identity.value
  const upload = (index: number) => present(calls[index], 'the requested upload')
  const render = () =>
    h(MarkdownEditor, {
      'label': 'Comment',
      'modelValue': text.value,
      'maxlength': maxlength,
      'onUpdate:modelValue': (value: string) => (text.value = value),
      'onSubmit': submitted,
    })
  const host = defineComponent({
    setup() {
      provideEditorImages((file, signal) => {
        const result = deferred<{ path: string }>()
        calls.push({ file, identity: identity.value, signal, result })
        return result.promise
      }, currentIdentity)
      return render
    },
  })
  const view = mount(host, { attachTo: document.body, global: { plugins: [createAppI18n('en')] } })
  const field = view.get<HTMLTextAreaElement>('textarea')
  const paste = (name: string, at: number, end = at) => {
    field.element.focus()
    field.element.setSelectionRange(at, end)
    const data = new DataTransfer()
    data.items.add(picture(name))
    field.element.dispatchEvent(
      new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: data }),
    )
  }
  return { calls, field, identity, paste, submitted, text, upload, view }
}

describe('pictures in a draft', () => {
  it('keeps an earlier upload failure visible after a queued later picture succeeds', async () => {
    const edit = editing()
    try {
      edit.paste('missing.png', 7)
      edit.paste('kept.png', 7)
      await flushPromises()
      edit.upload(0).result.reject(new Error('unavailable'))
      await flushPromises()
      expect(edit.view.text()).toContain('could not be attached')
      edit.upload(1).result.resolve({ path: path('b') })
      await flushPromises()
      expect(edit.text.value).toContain('kept.png')
      expect(edit.text.value).not.toContain('missing.png')
      expect(edit.view.text()).toContain('could not be attached')
      expect(edit.view.text()).not.toContain('Picture attached.')
    } finally {
      edit.view.unmount()
    }
  })

  it.each([
    [6, 6],
    [0, 6],
    [1, 4],
  ])(
    'keeps paste order when both pictures replace the selection from %i to %i',
    async (start, end) => {
      const edit = editing()
      try {
        edit.paste('alpha.png', start, end)
        edit.paste('beta.png', start, end)
        await flushPromises()
        edit.upload(0).result.resolve({ path: path('a') })
        await flushPromises()
        edit.upload(1).result.resolve({ path: path('b') })
        await flushPromises()
        const before = 'Before after'.slice(0, start)
        expect(edit.text.value).toBe(
          `${before}${before ? '\n' : ''}![alpha.png](<${path('a')}>)\n![beta.png](<${path('b')}>)\n${'Before after'.slice(end)}`,
        )
      } finally {
        edit.view.unmount()
      }
    },
  )

  it('reserves the insertion before reading bytes and refuses submission until it finishes', async () => {
    const edit = editing()
    edit.paste('first.png', 7)
    await edit.field.trigger('keydown', { key: 'Enter', ctrlKey: true })
    expect(edit.submitted).not.toHaveBeenCalled()
    await flushPromises()
    expect(edit.calls).toHaveLength(1)
    edit.upload(0).result.resolve({ path: path('a') })
    await flushPromises()
    await edit.field.trigger('keydown', { key: 'Enter', ctrlKey: true })
    expect(edit.submitted).toHaveBeenCalledOnce()
    expect(edit.text.value).toBe(`Before \n![first.png](<${path('a')}>)\nafter`)
    edit.view.unmount()
  })

  it('queues a second paste without aborting the first and follows typing around each point', async () => {
    const edit = editing()
    edit.paste('first.png', 7)
    await flushPromises()
    await edit.field.setValue('Before typed after')
    edit.paste('second.png', 13)
    await flushPromises()
    expect(edit.calls).toHaveLength(1)
    expect(edit.upload(0).signal.aborted).toBe(false)
    edit.upload(0).result.resolve({ path: path('a') })
    await flushPromises()
    expect(edit.calls).toHaveLength(2)
    edit.field.element.setSelectionRange(0, 0)
    edit.upload(1).result.resolve({ path: path('b') })
    await flushPromises()
    expect(edit.text.value).toBe(
      `Before \n![first.png](<${path('a')}>)\ntyped \n![second.png](<${path('b')}>)\nafter`,
    )
    edit.view.unmount()
  })

  it('keeps focus and the current selection when an earlier picture finishes', async () => {
    const edit = editing()
    edit.paste('first.png', 7)
    await flushPromises()
    edit.field.element.setSelectionRange(0, 6)
    const elsewhere = document.createElement('button')
    document.body.append(elsewhere)
    elsewhere.focus()
    edit.upload(0).result.resolve({ path: path('a') })
    await flushPromises()
    expect(edit.text.value).toBe(`Before \n![first.png](<${path('a')}>)\nafter`)
    expect(document.activeElement).toBe(elsewhere)
    expect([edit.field.element.selectionStart, edit.field.element.selectionEnd]).toEqual([0, 6])
    edit.view.unmount()
    elsewhere.remove()
  })

  it.each([
    { inputType: 'deleteContentBackward', caret: 1, expected: 2 },
    { inputType: 'deleteContentForward', caret: 5, expected: 3 },
  ])(
    'follows $inputType before or after identical text',
    async ({ inputType, caret, expected }) => {
      const edit = editing('aaaaaa')
      edit.paste('first.png', 3)
      await flushPromises()
      edit.field.element.setSelectionRange(caret, caret)
      edit.field.element.dispatchEvent(new InputEvent('beforeinput', { inputType, bubbles: true }))
      await edit.field.setValue('aaaaa')
      edit.upload(0).result.resolve({ path: path('a') })
      await flushPromises()
      expect(edit.text.value).toBe(
        `${'a'.repeat(expected)}\n![first.png](<${path('a')}>)\n${'a'.repeat(5 - expected)}`,
      )
      edit.view.unmount()
    },
  )

  it('does not attach a late result or queued file to a different card', async () => {
    const edit = editing()
    edit.paste('first.png', 7)
    await flushPromises()
    edit.paste('second.png', 7)
    edit.identity.value = 'second-card'
    edit.text.value = 'Another draft'
    await flushPromises()
    expect(edit.upload(0).signal.aborted).toBe(true)
    edit.upload(0).result.resolve({ path: path('a') })
    await flushPromises()
    expect(edit.calls).toHaveLength(1)
    expect(edit.text.value).toBe('Another draft')
    edit.view.unmount()
  })

  it('keeps successful pictures and typed words when a later upload fails', async () => {
    const edit = editing()
    edit.paste('first.png', 7)
    await flushPromises()
    edit.upload(0).result.resolve({ path: path('a') })
    await flushPromises()
    const kept = edit.text.value
    edit.paste('second.png', kept.length)
    await flushPromises()
    await edit.field.setValue(`${kept} Extra words`)
    edit.upload(1).result.reject(new Error('connection lost'))
    await flushPromises()
    expect(edit.text.value).toBe(`${kept} Extra words`)
    expect(edit.view.text()).toContain('could not be attached')
    await edit.field.trigger('keydown', { key: 'Enter', ctrlKey: true })
    expect(edit.submitted).toHaveBeenCalledOnce()
    edit.view.unmount()
  })

  it('says when the uploaded image cannot fit instead of announcing that it was inserted', async () => {
    const edit = editing('Text', 12)
    edit.paste('first.png', 4)
    await flushPromises()
    edit.upload(0).result.resolve({ path: path('a') })
    await flushPromises()
    expect(edit.text.value).toBe('Text')
    expect(edit.view.text()).toContain('not enough room')
    expect(edit.view.text()).not.toContain('Picture attached.')
    edit.view.unmount()
  })
})
