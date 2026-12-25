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
  /** How many stand before the rest are asked for; a list that parts may say where it may be cut. */
  first: () => number,
  /** The row standing at an index once every row is drawn; it can take focus. */
  rowAt: (index: number) => HTMLElement | null | undefined,
) {
  const whole = ref(false)
  const shown = computed(() => (whole.value ? rows() : rows().slice(0, first())))
  /** Whether rows are left out, so the press stands. */
  const folded = computed(() => rows().length > shown.value.length)

  /** Draws every row, for a reader brought to one of the rest by something else than the press. */
  function unfold() {
    whole.value = true
  }

  async function showAll() {
    const at = shown.value.length
    unfold()
    await nextTick()
    const row = rowAt(at)
    if (row) placeFocus(row)
  }

  return { folded, showAll, shown, unfold }
}
