/**
 * A long list that begins with its first rows and shows the rest on request, by a press that then
 * goes: the reader is put on the first row that came, or their focus fell to the page with the
 * press. The press says how many there are in all (`platform.actions.showAll`). A list that folds
 * back, a chain's or a lane's, keeps its own press and needs none of this.
 */
import { computed, nextTick, ref } from 'vue'

import { placeFocus } from '@/shared/lib/scriptedFocus.ts'

export function useFirstRows<T>(
  rows: () => readonly T[],
  first: number,
  /** The row standing at an index once every row is drawn; it can take focus. */
  rowAt: (index: number) => HTMLElement | null | undefined,
) {
  const whole = ref(false)
  const shown = computed(() => (whole.value ? rows() : rows().slice(0, first)))
  /** Whether rows are left out, so the press stands. */
  const folded = computed(() => rows().length > shown.value.length)

  async function showAll() {
    whole.value = true
    await nextTick()
    const row = rowAt(first)
    if (row) placeFocus(row)
  }

  return { folded, showAll, shown }
}
