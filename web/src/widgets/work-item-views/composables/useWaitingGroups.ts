/**
 * Which of the board's groups of waiting tasks stand open: the lower part of a column of work
 * under way, whose tasks nobody works on (`splitWork`). `id` is the state's, or the lane's and
 * the state's on a grouped board.
 *
 * A group starts folded, and the reader's choice is kept per planning space as the board's
 * other folds are. Where nobody works on anything in the column the group stands open by
 * itself, or the column would read as empty; it then stays so for as long as the board is
 * open, since an agent that starts work must not fold the tiles the reader is among.
 *
 * Under a filter every group is open, whatever was chosen: a search shows what it found. What
 * the reader folds there holds for that filter alone and is not kept.
 */
import { ref, watch } from 'vue'

import { useFoldChoices } from '@/shared/lib/useFoldChoices.ts'

const STORAGE_KEY = 'valkama-board-waiting'

export function useWaitingGroups(input: {
  /** The filter in force as a text, empty for none: another one starts anew. */
  filter: () => string
  /** The groups of the columns nobody works in. */
  idle: () => readonly string[]
  space: () => string
}) {
  const { choices, choose } = useFoldChoices(STORAGE_KEY, input.space)
  const raised = ref<ReadonlySet<string>>(new Set())
  const putAway = ref<ReadonlySet<string>>(new Set())

  watch(input.space, () => (raised.value = new Set()))
  watch(input.filter, () => (putAway.value = new Set()))
  watch(
    input.idle,
    (ids) => {
      // A filter that leaves only waiting work says nothing of the column.
      if (!input.filter() && ids.some((id) => !raised.value.has(id)))
        raised.value = new Set([...raised.value, ...ids])
    },
    { immediate: true },
  )

  const isOpen = (id: string): boolean =>
    input.filter() ? !putAway.value.has(id) : !(choices.value[id] ?? !raised.value.has(id))

  function toggle(id: string) {
    const open = isOpen(id)
    if (!input.filter()) {
      choose(id, open, !raised.value.has(id))
      return
    }
    const rest = [...putAway.value].filter((other) => other !== id)
    putAway.value = new Set(open ? [...rest, id] : rest)
  }

  return { isOpen, toggle }
}
