import { watch } from 'vue'

import type { PendingCount } from '@/features/input-requests/composables/useInputRequests.ts'

/** The title keeps the open card or module, even when the owner has nothing to answer. */
export function requestWindowTitle(count: PendingCount | null, context: string) {
  const title = context ? `${context} · Valkama` : 'Valkama'
  if (count === 'unknown') return `(?) ${title}`
  if (!count || count.value === 0) return title
  return `(${count.value}${count.incomplete ? '+' : ''}) ${title}`
}

/** The window carries what `title` names, and keeps its last title while that is null. */
export function useWindowTitle(title: () => string | null) {
  watch(
    title,
    (next) => {
      if (next !== null) document.title = next
    },
    { immediate: true },
  )
}
