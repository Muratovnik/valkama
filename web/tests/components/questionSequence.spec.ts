import { computed, effectScope, nextTick, reactive, ref } from 'vue'
import { createI18n } from 'vue-i18n'

import { mount } from '@vue/test-utils'
import { expect, it } from 'vitest'

import SequenceDecision from '@/features/input-requests/components/SequenceDecision.vue'
import { useQuestionSequence } from '@/features/input-requests/composables/useQuestionSequence.ts'
import { requestIdentity } from '@/features/input-requests/utils/requestIdentity.ts'
import { EMPTY_DRAFT } from '@/features/input-requests/utils/validateAnswers.ts'
import type { RequestDraft } from '@/features/input-requests/utils/validateAnswers.ts'

import { messages } from '@/shared/i18n/index.ts'
import ChoiceSelect from '@/shared/ui/ChoiceSelect.vue'
import { editorSubmitAllowed } from '@/shared/ui/editorSubmit.ts'
import MarkdownEditor from '@/shared/ui/MarkdownEditor.vue'

import { kindAnswer, requestEntry } from '../support/inputRequests.ts'
import { present } from '../support/present.ts'

it('keeps the selected answer and typed words with their question across modes and steps', async () => {
  const first = requestEntry()
  const second = requestEntry()
  second.request.request_id = '22222222-2222-4222-8222-222222222223'
  second.request.fields.push({
    id: 'notes',
    label: 'Notes',
    type: 'text',
    required: false,
    options: [],
  })
  const a = requestIdentity(first),
    b = requestIdentity(second)
  const props = reactive({
    sequence: false,
    waiting: new Set([a, b]),
    drafts: {
      [b]: { ...EMPTY_DRAFT, answers: { proceed: true, notes: 'typed privately' }, note: 'keep' },
    } as Record<string, RequestDraft>,
  })
  const scope = effectScope()
  const queue = present(
    scope.run(() =>
      useQuestionSequence(
        computed(() => [first, second]),
        props,
      ),
    ),
    'question sequence',
  )
  props.sequence = true
  await nextTick()
  expect(queue.visible.value).toEqual([first])
  queue.pinned.value = b
  await nextTick()
  expect(queue.index.value).toBe(1)
  expect(queue.visible.value).toEqual([second])
  expect(props.drafts[b]).toEqual({
    ...EMPTY_DRAFT,
    answers: { proceed: true, notes: 'typed privately' },
    note: 'keep',
  })
  props.waiting.delete(b)
  await nextTick()
  expect(queue.visible.value).toEqual([first, second])
  expect(queue.sequenceActive.value).toBe(false)
  props.drafts[b] = { ...EMPTY_DRAFT, answers: { proceed: false } }
  props.waiting.add(b)
  await nextTick()
  expect(queue.visible.value).toEqual([second])
  expect(props.drafts[b].answers).toEqual({ proceed: false })
  queue.pinned.value = a
  await nextTick()
  expect(queue.visible.value).toEqual([first])
  props.waiting.delete(b)
  await nextTick()
  expect(queue.queue.value).toEqual([first])
  scope.stop()
})

it('leaves Enter, Ctrl+Enter and Cmd+Enter in the sequential text field', async () => {
  const wrapper = mount(MarkdownEditor, {
    props: { label: 'Reason', modelValue: 'typed', hideTools: true },
    global: {
      plugins: [createI18n({ legacy: false, locale: 'en', messages })],
      provide: { [editorSubmitAllowed as symbol]: ref(false) },
    },
  })
  for (const modifiers of [{}, { ctrlKey: true }, { metaKey: true }]) {
    const key = new KeyboardEvent('keydown', {
      key: 'Enter',
      bubbles: true,
      cancelable: true,
      ...modifiers,
    })
    wrapper.get('textarea').element.dispatchEvent(key)
    expect(key.defaultPrevented).toBe(false)
  }
  expect(wrapper.emitted('submit')).toBeUndefined()
  wrapper.unmount()
})

it('requires a separate send, shows the chosen effect and forgets the choice on a new revision', async () => {
  const entry = requestEntry()
  entry.request.purpose = 'review'
  const wrapper = mount(SequenceDecision, {
    props: {
      entry,
      answers: [
        kindAnswer('Return…', { answer: 'return' }, { effect: 'TASK-7 goes back to work.' }),
        kindAnswer('Accept', { answer: 'accept' }, { blocked: 'Check the file first' }),
      ],
      busy: false,
      disabled: false,
      laterOpen: false,
      refreshable: false,
      sending: false,
    },
    global: { plugins: [createI18n({ legacy: false, locale: 'en', messages })] },
  })
  const select = wrapper.getComponent(ChoiceSelect)
  // Send is the second press, so an answer that asks in the list promises nothing more here.
  const { options } = select.props() as unknown as { options: { label: string }[] }
  expect(options.map(({ label }) => label)).toEqual(['Return', 'Accept'])
  await select.vm.$emit('update:modelValue', 'accept')
  await nextTick()
  expect(wrapper.text()).toContain('Check the file first')
  expect(wrapper.find('[role="status"]').exists()).toBe(false)
  select.vm.$emit('update:modelValue', 'return')
  await nextTick()
  expect(wrapper.get('[role="status"]').text()).toContain('TASK-7 goes back to work.')
  expect(wrapper.emitted('answer')).toBeUndefined()
  await wrapper.setProps({ entry: { ...entry, request: { ...entry.request } } })
  expect(wrapper.get('[role="status"]').text()).toContain('TASK-7 goes back to work.')
  const send = () => present(wrapper.findAll('button').at(-1), 'confirmation')
  await send().trigger('click')
  expect(wrapper.emitted('answer')).toEqual([[0, true]])
  await wrapper.setProps({ busy: true, sending: true })
  expect(send().element.disabled).toBe(true)
  expect(wrapper.get('.request-buttons [role="status"] svg').attributes('aria-hidden')).toBe('true')
  expect(wrapper.text()).toContain('TASK-7 goes back to work.')
  await send().trigger('click')
  expect(wrapper.emitted('answer')).toEqual([[0, true]])
  await wrapper.setProps({
    entry: { ...entry, request: { ...entry.request, revision: 2 } },
    busy: false,
    sending: false,
  })
  expect(wrapper.find('[role="status"]').exists()).toBe(false)
  expect(send().element.disabled).toBe(true)
  wrapper.unmount()
})
