/**
 * The markdown editor's toolbar: its buttons are named, act on the text the way typing does
 * and rest while the text cannot be written.
 *
 * What the toolbar does to text is `markdownEdits.test.ts`. Undo and the real
 * editing path are a browser's to show, in `production-editor.spec.ts`: here the
 * field has no `execCommand`, so these run the stand-in that keeps the text right.
 */
import { AtSign } from '@lucide/vue'
import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { hintOf } from '../support/hint.ts'
import { mountEditor, tool, type } from '../support/mountEditor.ts'

const formatting = (editor: ReturnType<typeof mountEditor>['wrapper']) =>
  editor.findAll('[role="group"] button:not([role="tab"])')

describe('MarkdownEditor toolbar', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('draws real, named, titled buttons that cannot submit a form, in either language', () => {
    const names = (locale: 'en' | 'ru') =>
      formatting(mountEditor({ locale }).wrapper).map((button) => {
        expect(button.attributes('type')).toBe('button')
        return [button.attributes('aria-label'), hintOf(button)]
      })
    expect(names('en')).toEqual([
      ['Mention a task, a conversation or a file', 'Mention a task, a conversation or a file'],
      ['Bold', 'Bold (Ctrl+B)'],
      ['Italic', 'Italic (Ctrl+I)'],
      ['Code', 'Code'],
      ['Link', 'Link'],
      ['Bulleted list', 'Bulleted list'],
    ])
    expect(names('ru')).toEqual([
      ['Упомянуть задачу, переписку или файл', 'Упомянуть задачу, переписку или файл'],
      ['Жирный', 'Жирный (Ctrl+B)'],
      ['Курсив', 'Курсив (Ctrl+I)'],
      ['Код', 'Код'],
      ['Ссылка', 'Ссылка'],
      ['Маркированный список', 'Маркированный список'],
    ])
  })

  it('offers no mention where the host has no list to open', () => {
    const { wrapper } = mountEditor({ suggest: null })
    expect(wrapper.find('button[aria-label^="Mention"]').exists()).toBe(false)
    expect(wrapper.find('button[aria-label="Bold"]').exists()).toBe(true)
  })

  it('turns the buttons off in preview and while the text is being sent', async () => {
    const { wrapper } = mountEditor()
    // Preview disables formatting but leaves the view tabs available to return to writing.
    const off = () => formatting(wrapper).map((button) => button.element.hasAttribute('disabled'))
    const drawn = off().length
    expect(drawn).toBeGreaterThan(0)
    expect(off()).toEqual(Array.from({ length: drawn }, () => false))
    await wrapper.setProps({ preview: true })
    expect(off()).toEqual(Array.from({ length: drawn }, () => true))
    await wrapper.setProps({ preview: false, disabled: true })
    expect(off()).toEqual(Array.from({ length: drawn }, () => true))
  })

  it('applies a button to the selection and sends the change the way typing does', async () => {
    const { wrapper, text } = mountEditor()
    await type(wrapper, 'a word here')
    const field = wrapper.get<HTMLTextAreaElement>('textarea')
    field.element.setSelectionRange(2, 6)
    await tool(wrapper, 'Bold').trigger('click')
    await flushPromises()
    expect(text.value).toBe('a **word** here')
    expect([field.element.selectionStart, field.element.selectionEnd]).toEqual([4, 8])
    expect(document.activeElement).toBe(field.element)
  })

  it('writes an @ from the button and opens the same list a typed one does', async () => {
    const { wrapper, text, suggest } = mountEditor()
    await type(wrapper, 'See')
    const mention = tool(wrapper, 'Mention a task, a conversation or a file')
    const expected = mount(AtSign)
    expect(mention.get('svg path').attributes('d')).toBe(expected.get('path').attributes('d'))
    expect(mention.get('svg circle').attributes()).toMatchObject({
      cx: expected.get('circle').attributes('cx'),
      cy: expected.get('circle').attributes('cy'),
      r: expected.get('circle').attributes('r'),
    })
    expected.unmount()
    await mention.trigger('click')
    await flushPromises()
    // After a word it needs a space to start one of its own.
    expect(text.value).toBe('See @')
    await vi.advanceTimersByTimeAsync(250)
    await flushPromises()
    expect(suggest).toHaveBeenCalledExactlyOnceWith('', expect.any(AbortSignal))
    await wrapper.findAll('[role="option"]')[0]?.trigger('click')
    await flushPromises()
    expect(text.value).toBe('See MAIN-12 ')
  })

  it('makes an edit whole or not at all at the length limit', async () => {
    const { wrapper, text } = mountEditor({ maxlength: 6 })
    await type(wrapper, 'abc')
    const field = wrapper.get<HTMLTextAreaElement>('textarea')
    field.element.setSelectionRange(0, 3)
    await tool(wrapper, 'Bold').trigger('click')
    await flushPromises()
    expect(text.value).toBe('abc')
    await tool(wrapper, 'Italic').trigger('click')
    await flushPromises()
    expect(text.value).toBe('*abc*')
  })

  it('takes Ctrl+B and Ctrl+I by the key’s place, whatever letter the layout gives it', async () => {
    const { wrapper, text } = mountEditor()
    await type(wrapper, 'word')
    const field = wrapper.get<HTMLTextAreaElement>('textarea')
    field.element.setSelectionRange(0, 4)
    await field.trigger('keydown', { key: 'и', code: 'KeyB', ctrlKey: true })
    await flushPromises()
    expect(text.value).toBe('**word**')
    await field.trigger('keydown', { key: 'ш', code: 'KeyI', metaKey: true })
    await flushPromises()
    expect(text.value).toBe('***word***')
    // Another modifier makes it another shortcut, which belongs to someone else.
    await field.trigger('keydown', { key: 'и', code: 'KeyB', ctrlKey: true, shiftKey: true })
    await field.trigger('keydown', { key: 'и', code: 'KeyB' })
    await flushPromises()
    expect(text.value).toBe('***word***')
  })
})
