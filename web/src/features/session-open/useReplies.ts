import { computed, onBeforeUnmount, shallowRef, watch } from 'vue'
import type { Ref } from 'vue'

import { useEventListener, useResizeObserver } from '@vueuse/core'

import { entryPlace, visibleEdges } from '@/features/session-open/visibleRows.ts'

import { conversationReplies } from '@/shared/api/sessionTranscriptApi.ts'
import type {
  TranscriptEntry,
  TranscriptReply,
  TranscriptTarget,
} from '@/shared/api/sessionTranscriptApi.ts'
import { plainText } from '@/shared/lib/richText.ts'

/** One mark of the rail: a reply, lit while its turn is on screen. */
export interface ReplyMark extends TranscriptReply {
  lit: boolean
}

/** With one reply there is nowhere to go. */
const LEAST = 2
const MOST = 60

/** A rail of a great many replies keeps its ends and drops evenly between them. */
function thinned(replies: readonly TranscriptReply[]) {
  if (replies.length <= MOST) return replies
  const step = (replies.length - 1) / (MOST - 1)
  return Array.from({ length: MOST }, (_, index) => replies[Math.round(index * step)])
}

/**
 * Where the person spoke in the whole conversation, loaded or not, and which of those turns are
 * on screen. `view` is the scroller and the list the entries stand in.
 */
export function useReplies(
  target: TranscriptTarget,
  ready: () => boolean,
  entries: Readonly<Ref<readonly TranscriptEntry[]>>,
  view: Readonly<Record<'feed' | 'list', Readonly<Ref<HTMLElement | null>>>>,
) {
  const replies = shallowRef<TranscriptReply[]>([])
  let askedFor: string | undefined
  let controller: AbortController | null = null
  /** The newest of the person's messages among the loaded entries: a new one asks again. */
  const newest = computed(() => {
    const at = entries.value.map(({ kind }) => kind).lastIndexOf('user')
    return entries.value[at]?.id ?? ''
  })
  async function load(id: string) {
    askedFor = id
    controller?.abort()
    const request = new AbortController()
    controller = request
    try {
      const answer = await conversationReplies(target, request.signal)
      if (request.signal.aborted) return
      replies.value = answer.replies.map((reply) => ({
        ...reply,
        text: plainText(reply.text),
        answer: plainText(reply.answer),
      }))
    } catch {
      // The rail is a shortcut: without it the conversation reads as it did.
      if (!request.signal.aborted) replies.value = []
    }
  }
  watch(
    [ready, newest],
    ([can, id]) => {
      if (!can || askedFor === id) return
      if (askedFor === undefined || !replies.value.some((reply) => reply.id === id)) void load(id)
    },
    { immediate: true },
  )
  onBeforeUnmount(() => controller?.abort())

  /** The first and the last entry on screen, or the runs they are folded in. */
  const edges = shallowRef<readonly [string, string] | null>(null)
  function measure() {
    const seen = visibleEdges(view.feed.value, view.list.value)
    if (seen && (seen[0] !== edges.value?.[0] || seen[1] !== edges.value[1])) edges.value = seen
  }
  useEventListener(view.feed, 'scroll', measure, { passive: true })
  useResizeObserver([view.feed, view.list], measure)
  watch(entries, measure, { flush: 'post' })

  return computed<ReplyMark[]>(() => {
    if (replies.value.length < LEAST) return []
    const shown = thinned(replies.value)
    const [first, last] = edges.value?.map((id) => entryPlace(id)) ?? [0, -1]
    return shown.map((reply, index) => {
      const next = shown[index + 1]
      return {
        ...reply,
        lit: entryPlace(reply.id) <= last && (!next || entryPlace(next.id) > first),
      }
    })
  })
}
