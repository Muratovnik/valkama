import { computed } from 'vue'
import type { Ref } from 'vue'

import { requestIdentity } from '@/features/input-requests/utils/requestIdentity.ts'

import type { InputRequestEntry } from '@/shared/api/inputRequestModel.ts'

/**
 * The way through the questions of the tab shown: those that wait, with the one on show in its
 * place among them after it stopped waiting, so that a step from an answered one goes on.
 */
export function useQuestionWay(
  shown: Readonly<Ref<InputRequestEntry[]>>,
  props: {
    sequence: boolean
    waiting: ReadonlySet<string>
    chosen?: InputRequestEntry | undefined
  },
) {
  const waits = (entry: InputRequestEntry) => props.waiting.has(requestIdentity(entry))
  const chosenKey = computed(() => (props.chosen ? requestIdentity(props.chosen) : ''))
  const waiting = computed(() => shown.value.filter((entry) => waits(entry)))
  const queue = computed(() =>
    shown.value.filter((entry) => waits(entry) || requestIdentity(entry) === chosenKey.value),
  )
  /** Where the question on show stands on the way; -1 for one off it, or none. */
  const at = computed(() =>
    queue.value.findIndex((entry) => requestIdentity(entry) === chosenKey.value),
  )
  const multiple = computed(() => waiting.value.length > 1)
  /** One at a time: the list gives way to the question, and an answer leaves it on show. */
  const sequenceActive = computed(() => props.sequence && multiple.value)
  /** The first that waits after this one, round the end of the list. */
  function after(entry: InputRequestEntry) {
    const key = requestIdentity(entry)
    const from = shown.value.findIndex((candidate) => requestIdentity(candidate) === key)
    const rest = [...shown.value.slice(from + 1), ...shown.value.slice(0, Math.max(from, 0))]
    return rest.find((candidate) => waits(candidate))
  }
  return { after, at, chosenKey, multiple, queue, sequenceActive, waiting }
}
