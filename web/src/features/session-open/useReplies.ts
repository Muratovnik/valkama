import { computed, onBeforeUnmount, shallowRef, watch } from 'vue'
import type { Ref } from 'vue'

import { useEventListener, useResizeObserver } from '@vueuse/core'

import { firstVisible } from '@/features/session-open/visibleRows.ts'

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

/** Where an entry stands in the journal: the server names it by its line's byte and its part. */
function placeOf(id: string) {
  const [line, part] = id.split('.').map(Number)
  return line * 1000 + part
}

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
  const idOf = ({ dataset }: HTMLElement) => dataset.transcriptEntry ?? dataset.transcriptGroup
  function measure() {
    const box = view.feed.value
    const rows = view.list.value?.children
    if (!box?.clientHeight || !rows?.length) return
    const { top, bottom } = box.getBoundingClientRect()
    const end = rows[rows.length - 1] as HTMLElement
    const first = firstVisible(rows, top) ?? end
    let last = firstVisible(rows, bottom) ?? end
    if (last !== first && last.getBoundingClientRect().top >= bottom)
      last = (last.previousElementSibling as HTMLElement | null) ?? last
    const seen = [idOf(first), idOf(last)] as const
    if (!seen[0] || !seen[1]) return
    if (seen[0] !== edges.value?.[0] || seen[1] !== edges.value[1]) edges.value = [seen[0], seen[1]]
  }
  useEventListener(view.feed, 'scroll', measure, { passive: true })
  useResizeObserver([view.feed, view.list], measure)
  watch(entries, measure, { flush: 'post' })

  return computed<ReplyMark[]>(() => {
    if (replies.value.length < LEAST) return []
    const shown = thinned(replies.value)
    const [first, last] = edges.value?.map((id) => placeOf(id)) ?? [0, -1]
    return shown.map((reply, index) => {
      const next = shown[index + 1]
      return {
        ...reply,
        lit: placeOf(reply.id) <= last && (!next || placeOf(next.id) > first),
      }
    })
  })
}
