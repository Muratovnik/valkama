import { computed, shallowRef, watch } from 'vue'
import type { Ref } from 'vue'

import { useDocumentVisibility, useElementVisibility } from '@vueuse/core'

import type { TranscriptTarget } from '@/shared/api/sessionTranscriptApi.ts'

/** How often a journal on show is asked again. */
const AGAIN_MS = 10_000

interface Source<Target, Answer> {
  /** What stands for an answer that did not come. */
  failed: Answer
  allowed: () => boolean
  read: (target: Target, signal: AbortSignal) => Promise<Answer>
  /** False keeps the last answer and asks no more; `allowed` false drops it. */
  reading?: () => boolean
}

/**
 * The latest answer about one live journal, asked again every ten seconds while its region is
 * in sight and the window is open. Another journal starts without an answer; one merely out of
 * sight keeps its last.
 */
export function useJournalPoll<Target extends TranscriptTarget, Answer>(
  region: Readonly<Ref<HTMLElement | null>>,
  current: () => Target,
  source: Source<Target, Answer>,
) {
  const inView = useElementVisibility(region)
  const visibility = useDocumentVisibility()
  const enabled = computed(source.allowed)
  const active = computed(
    () =>
      enabled.value &&
      (source.reading?.() ?? true) &&
      inView.value &&
      visibility.value === 'visible',
  )
  const answer = shallowRef<Answer | null>(null)

  // A poll of the host replaces every row object, even for an unchanged participant.
  const target = computed<Target>((previous) => {
    const next = current()
    return previous &&
      previous.agent_id === next.agent_id &&
      previous.session_id === next.session_id &&
      previous.client === next.client &&
      previous.via === next.via
      ? previous
      : next
  })

  watch(
    [target, enabled, active],
    ([journal, allowed, visible], [previous], onCleanup) => {
      if (!allowed || journal !== previous) answer.value = null
      if (!visible) return
      const request = new AbortController()
      let timer: ReturnType<typeof setTimeout> | undefined
      onCleanup(() => {
        request.abort()
        clearTimeout(timer)
      })
      async function read() {
        try {
          const next = await source.read(journal, request.signal)
          if (!request.signal.aborted) answer.value = next
        } catch {
          if (!request.signal.aborted) answer.value = source.failed
        }
        if (!request.signal.aborted) timer = setTimeout(() => void read(), AGAIN_MS)
      }
      void read()
    },
    { immediate: true },
  )
  return { active, answer }
}
