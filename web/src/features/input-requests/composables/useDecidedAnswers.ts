import { computed, onScopeDispose, ref, shallowRef, watch } from 'vue'

import { useDebounceFn } from '@vueuse/core'

import { requestIdentity } from '@/features/input-requests/utils/requestIdentity.ts'

import { fetchDecidedRequests } from '@/shared/api/inputRequestApi.ts'
import type { QuestionScope } from '@/shared/api/inputRequestApi.ts'
import type { InputRequestEntry, InputRequestList } from '@/shared/api/inputRequestModel.ts'
import { overLimit, TEXT_LIMITS } from '@/shared/lib/textLimit.ts'

/** How long typing rests before the words are searched. */
const PAUSE = 200

/**
 * What the owner decided, the newest first, and the search through it: the words typed, the
 * answers read so far and how many there are. It reads while its tab is open, and again when the
 * words or the scope change; what was found stays on the screen until the new answer lands, and
 * the words live as long as the inbox does. A page that lands after the words moved on is dropped.
 */
export function useDecidedAnswers(host: {
  open: () => boolean
  scope: () => QuestionScope | null
}) {
  const words = ref('')
  const entries = shallowRef<InputRequestEntry[]>([])
  const last = shallowRef<InputRequestList | null>(null)
  const loading = ref(false)
  const failed = ref(false)
  /** The words the entries shown were found by. */
  const found = ref('')
  /** More words than the server searches by ask nothing; the field says so itself. */
  const asked = computed(() => words.value.trim())
  const long = computed(() => overLimit(asked.value, TEXT_LIMITS.decision))
  /** Where the next page starts. */
  let next = 0
  let controller: AbortController | undefined

  async function read(offset = 0) {
    controller?.abort()
    if (!host.open() || long.value) {
      loading.value = false
      return
    }
    const { signal } = (controller = new AbortController())
    const sought = asked.value
    loading.value = true
    failed.value = false
    try {
      const scope = host.scope()
      const page = await fetchDecidedRequests({ offset, scope, signal, words: sought })
      if (signal.aborted) return
      // An answer given meanwhile moves the pages by one: what repeats stands once.
      const kept = new Map(
        [...(offset ? entries.value : []), ...page.items].map((entry) => [
          requestIdentity(entry),
          entry,
        ]),
      )
      entries.value = [...kept.values()]
      last.value = page
      next = offset + page.items.length
      found.value = sought
    } catch {
      if (!signal.aborted) failed.value = true
    } finally {
      if (!signal.aborted) loading.value = false
    }
  }
  const delayed = useDebounceFn(() => read(), PAUSE)
  watch(asked, () => void delayed())
  watch(
    [host.open, host.scope],
    ([open, scope], [, before]) => {
      if (scope !== before) {
        entries.value = []
        last.value = null
      }
      if (open) void read()
      else controller?.abort()
    },
    { immediate: true },
  )
  onScopeDispose(() => {
    delayed.cancel()
    controller?.abort()
  })

  return {
    coverage: computed(() => last.value?.coverage ?? []),
    entries,
    failed,
    found,
    /** How many one more press brings; 0 when all are read. */
    left: computed(() =>
      last.value?.has_more
        ? Math.min(last.value.limit, Math.max(1, last.value.total - entries.value.length))
        : 0,
    ),
    loading,
    more: () => read(next),
    read: computed(() => last.value !== null),
    refresh: () => void read(),
    total: computed(() => last.value?.total ?? 0),
    words,
  }
}
