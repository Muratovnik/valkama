/** A mounted markdown editor in a drawer, as its component tests drive it. */
import { createI18n } from 'vue-i18n'

import { mount } from '@vue/test-utils'
import { vi } from 'vitest'

import { messages } from '@/shared/i18n/index.ts'
import MarkdownEditor from '@/shared/ui/MarkdownEditor.vue'
import type { EditorSuggestion } from '@/shared/ui/MarkdownEditor.vue'

export const rows: EditorSuggestion[] = [
  {
    key: '1',
    kind: 'task',
    name: 'MAIN-12',
    reference: 'MAIN-12',
    title: 'Parser',
    detail: 'Doing',
  },
  {
    key: '2',
    kind: 'task',
    name: 'MAIN-13',
    reference: 'MAIN-13',
    title: 'Renderer',
    detail: 'Done',
  },
]
export const file: EditorSuggestion = {
  key: 'file:docs/plan.md',
  kind: 'file',
  name: 'plan.md',
  reference: '[plan.md](docs/plan.md)',
  title: 'docs/plan.md',
  detail: '',
}

interface EditorOptions {
  error?: string
  hideLabel?: boolean
  hideTools?: boolean
  locale?: 'en' | 'ru'
  maxlength?: number
  preview?: boolean
  slots?: Record<string, string>
  suggest?: typeof rows | null
}

export function mountEditor(options: EditorOptions = {}) {
  const submitted = vi.fn()
  const chose = vi.fn()
  const suggest = vi.fn(async () => options.suggest ?? rows)
  const escapes = vi.fn()
  // The drawer the field stands in, which closes on an Escape that reaches it.
  const drawer = document.createElement('div')
  drawer.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') escapes()
  })
  document.body.append(drawer)
  const wrapper = mount(MarkdownEditor, {
    attachTo: drawer,
    props: {
      'label': 'Comment',
      'modelValue': '',
      'preview': options.preview ?? false,
      'error': options.error ?? '',
      'hideLabel': options.hideLabel ?? false,
      'hideTools': options.hideTools ?? false,
      ...(options.maxlength === undefined ? {} : { maxlength: options.maxlength }),
      'suggest': options.suggest === null ? undefined : suggest,
      'onUpdate:modelValue': (value: string) => void wrapper.setProps({ modelValue: value }),
      'onUpdate:preview': (value: boolean) => void wrapper.setProps({ preview: value }),
      'onSubmit': submitted,
      'onChose': chose,
    },
    slots: options.slots ?? {},
    global: {
      plugins: [createI18n({ legacy: false, locale: options.locale ?? 'en', messages })],
    },
  })
  const text = {
    get value() {
      return wrapper.props('modelValue')
    },
  }
  return { wrapper, text, submitted, suggest, escapes, chose }
}

/** Type as a person does: the value changes, the caret stays at its end. */
export async function type(wrapper: ReturnType<typeof mountEditor>['wrapper'], value: string) {
  const field = wrapper.get<HTMLTextAreaElement>('textarea')
  field.element.focus()
  await field.setValue(value)
  field.element.setSelectionRange(value.length, value.length)
  await field.trigger('input')
}

export const tool = (wrapper: ReturnType<typeof mountEditor>['wrapper'], name: string) =>
  wrapper.get(`button[aria-label="${name}"]`)
