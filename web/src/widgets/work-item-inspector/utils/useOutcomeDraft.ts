import { ref } from 'vue'

import { useDraftSource } from '@/widgets/work-item-inspector/utils/useDraftGuard.ts'

import { chosenTasks } from '@/shared/lib/mentionSuggest.ts'

/**
 * The outcome a closing move asks for, while it is written: its text, and the tasks chosen
 * from its `@` list. The text is a draft the card asks about before leaving; cleared, the
 * outcome forgets what was chosen in it too.
 */
export function useOutcomeDraft() {
  const text = ref('')
  const tasks = chosenTasks()
  const written = () => Boolean(text.value)
  useDraftSource('outcome', written)
  return {
    text,
    chose: tasks.chose,
    written,
    clear() {
      text.value = ''
      tasks.forget()
    },
    /** The report write's own fields: the outcome, and the tasks it tells. */
    report: () => ({ report: { done: text.value }, ...tasks.told(text.value) }),
  }
}
