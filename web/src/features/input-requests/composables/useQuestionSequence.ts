import { computed, ref, watch } from 'vue'
import type { Ref } from 'vue'

import { requestIdentity } from '@/features/input-requests/utils/requestIdentity.ts'
import type { RequestDraft } from '@/features/input-requests/utils/validateAnswers.ts'

import type { InputRequestEntry } from '@/shared/api/inputRequestModel.ts'

/** One question stays in place after an answer so that its outcome, including a refusal, can be read. */
export function useQuestionSequence(
  shown: Readonly<Ref<InputRequestEntry[]>>,
  props: { drafts: Record<string, RequestDraft>; sequence: boolean; waiting: ReadonlySet<string> },
  write: (id: string, value: RequestDraft) => void,
  pinned = ref(''),
) {
  const waits = (entry: InputRequestEntry) => props.waiting.has(requestIdentity(entry))
  const waiting = computed(() => shown.value.filter((entry) => waits(entry)))
  const multiple = computed(() => waiting.value.length > 1)
  const sequenceActive = computed(() => props.sequence && multiple.value)
  const queue = computed(() =>
    shown.value.filter((entry) => waits(entry) || requestIdentity(entry) === pinned.value),
  )
  const index = computed(() =>
    Math.max(
      0,
      queue.value.findIndex((entry) => requestIdentity(entry) === pinned.value),
    ),
  )
  const current = computed(() => queue.value[index.value])
  const visible = computed(() =>
    sequenceActive.value && current.value ? [current.value] : shown.value,
  )
  watch(
    () => {
      // Leaving the sequence clears the pin. A filter or poll can suspend it
      // while the list shows the remaining question and any outcomes together.
      if (!props.sequence) return ''
      return sequenceActive.value && current.value ? requestIdentity(current.value) : null
    },
    (id, previous) => {
      if (id === null) return
      const returning = previous === null || (previous === undefined && id === pinned.value)
      pinned.value = id
      if (!id || !current.value || returning) return
      const draft = props.drafts[id]
      if (!draft || draft.changing !== null) return
      const texts = new Set(
        current.value.request.fields
          .filter((field) => field.type === 'text')
          .map((field) => field.id),
      )
      const typed = Object.entries(draft.answers).filter(([field]) => texts.has(field))
      if (typed.length < Object.keys(draft.answers).length)
        write(id, { ...draft, answers: Object.fromEntries(typed) })
    },
    { immediate: true },
  )
  return { pinned, queue, index, visible, waiting, multiple, sequenceActive }
}
