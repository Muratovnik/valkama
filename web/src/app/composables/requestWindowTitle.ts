import { watch } from 'vue'
import type { Ref } from 'vue'

import type { Entry } from '@/app/composables/workspaceEntry.ts'

import type { PendingCount } from '@/features/input-requests/composables/useInputRequests.ts'

/** The title keeps the open card or module, even when the owner has nothing to answer. */
export function requestWindowTitle(count: PendingCount | null, context: string) {
  const title = context ? `${context} · Valkama` : 'Valkama'
  if (count === 'unknown') return `(?) ${title}`
  if (!count || count.value === 0) return title
  return `(${count.value}${count.incomplete ? '+' : ''}) ${title}`
}

/**
 * A conversation as the window names it. The browser keeps a page's title in its history, so a
 * name that leans on the session's id loses that part, and one that was nothing else gives way
 * to `unnamed`. Null for any other tab.
 */
export function conversationWindowTitle(tab: Entry | undefined, unnamed: string) {
  if (tab?.kind !== 'conversation') return null
  const { session_id: session } = tab.target
  const parts = tab.title
    .split(' · ')
    .filter((part) => !part.match(/[\da-f-]{4,}/giu)?.some((run) => session.includes(run)))
  return parts.join(' · ') || unnamed
}

/** The window carries what `name` says after the count, and keeps its last title while that is null. */
export function useWindowTitle(
  count: Readonly<Ref<PendingCount | null>>,
  name: () => string | null,
) {
  watch(
    () => {
      const context = name()
      return context === null ? null : requestWindowTitle(count.value, context)
    },
    (next) => {
      if (next !== null) document.title = next
    },
    { immediate: true },
  )
}
