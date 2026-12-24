import { ref } from 'vue'

import { useCardDraft } from '@/widgets/work-item-inspector/utils/useCardDraft.ts'
import type { StateMove } from '@/widgets/work-item-inspector/utils/useInspectorWrites.ts'

import { chosenTasks } from '@/shared/lib/mentionSuggest.ts'

/**
 * The outcome a closing move asks for, while it is written: its text, and the tasks chosen
 * from its `@` list. The text is a draft the card asks about before leaving, kept with the move it
 * was written for (`move`), which a kept outcome hands back (`held`); cleared, the outcome forgets
 * what was chosen in it too.
 */
export function useOutcomeDraft(
  item: () => string,
  host: { held: (move: StateMove | null) => void; move: () => StateMove | null },
) {
  const text = ref('')
  const tasks = chosenTasks()
  const written = () => Boolean(text.value)
  function clear() {
    text.value = ''
    tasks.forget()
  }
  useCardDraft('outcome', item, {
    dirty: written,
    fields() {
      const move = host.move()
      return { text: text.value, ...(move ? { move: move.key, name: move.name } : {}) }
    },
    restore(kept) {
      clear()
      const known = Boolean(kept.text && kept.move && kept.name)
      if (known) text.value = kept.text
      host.held(known ? { key: kept.move, name: kept.name } : null)
    },
  })
  return {
    text,
    chose: tasks.chose,
    written,
    clear,
    /** The report write's own fields: the outcome, and the tasks it tells. */
    report: () => ({ report: { done: text.value }, ...tasks.told(text.value) }),
  }
}
