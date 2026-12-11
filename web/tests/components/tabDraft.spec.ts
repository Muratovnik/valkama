/** Leaving with a draft is deliberate. Declining deletion must never submit the field. */
import { h, nextTick, ref } from 'vue'

import { mount } from '@vue/test-utils'
import { expect, it } from 'vitest'

import { provideDraftSpace, useTabDraft } from '@/widgets/work-item-inspector/utils/tabDraft.ts'
import {
  provideDraftGuard,
  useDraftSource,
} from '@/widgets/work-item-inspector/utils/useDraftGuard.ts'
import { useThreadForms } from '@/widgets/work-item-inspector/utils/useThreadForms.ts'

import { i18n } from '@/shared/i18n/index.ts'

import { present } from '../support/present.ts'

const emptyField = () => h('span')

it('keeps text for one space in this tab and refuses to leave when persisting it fails', async () => {
  let draft!: ReturnType<typeof useTabDraft>
  let guard!: ReturnType<typeof provideDraftGuard>
  const words = ref('first')
  let available = false
  let left = false
  const field = {
    setup() {
      draft = useTabDraft(() => 'one', 'description')
      useDraftSource('description', () => Boolean(words.value), {
        save: () => available && draft.write({ text: words.value }),
        forget: draft.forget,
      })
      return emptyField
    },
  }
  const renderField = () => h(field)
  const card = (space: string) =>
    mount({
      setup() {
        provideDraftSpace(() => space)
        guard = provideDraftGuard()
        return renderField
      },
    })
  let wrapper = card('one')
  let exit = guard.leave(() => {
    left = true
  })
  await nextTick()
  guard.stash()
  expect(guard.storageError.value).toBe(true)
  expect(left).toBe(false)
  available = true
  guard.stash()
  await exit
  expect(left).toBe(true)
  wrapper.unmount()
  wrapper = card('two')
  expect(draft.read()).toEqual({})
  wrapper.unmount()
  wrapper = card('one')
  expect(draft.read().text).toBe('first')
  words.value = 'second'
  window.dispatchEvent(new Event('pagehide'))
  expect(draft.read().text).toBe('second')
  exit = guard.leave(() => {})
  guard.discard()
  await exit
  expect(draft.read()).toEqual({})
  wrapper.unmount()
})

it('erasing a restored reply removes just that draft on the next visit', async () => {
  let guard!: ReturnType<typeof provideDraftGuard>
  const field = {
    setup() {
      const forms = useThreadForms(
        () => 'task',
        async () => {},
      )
      return () =>
        h(
          'div',
          ['first', 'second'].map((key) =>
            h('textarea', {
              value: forms.replies.value[key] ?? '',
              onInput: (event: Event) =>
                forms.setReply(key, (event.target as HTMLTextAreaElement).value),
            }),
          ),
        )
    },
  }
  const renderField = () => h(field)
  const card = () =>
    mount(
      {
        setup() {
          provideDraftSpace(() => 'board')
          guard = provideDraftGuard()
          return renderField
        },
      },
      { global: { plugins: [i18n] } },
    )
  let view = card()
  await present(view.findAll('textarea')[0], 'first reply').setValue('erased')
  await present(view.findAll('textarea')[1], 'second reply').setValue('other reply')
  const leave = guard.leave(() => {})
  guard.stash()
  await leave
  view.unmount()
  view = card()
  await present(view.findAll('textarea')[0], 'first reply').setValue('')
  view.unmount()
  view = card()
  expect(view.findAll('textarea').map((row) => row.element.value)).toEqual(['', 'other reply'])
  sessionStorage.clear()
  view.unmount()
})
