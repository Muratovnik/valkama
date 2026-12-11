import { nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import type { Ref } from 'vue'

import { useEventListener } from '@vueuse/core'

import { transcriptPage } from '@/shared/api/sessionTranscriptApi.ts'
import type { TranscriptEntry, TranscriptTarget } from '@/shared/api/sessionTranscriptApi.ts'

type Page = Awaited<ReturnType<typeof transcriptPage>>
type Read = 'latest' | 'earlier' | 'newer'
type State = 'loading' | 'ready' | 'failed' | 'unavailable' | 'reset'
const POLL_MS = 3000
const FOLLOW_WINDOW = 240

export function useTranscriptHistory(
  target: TranscriptTarget,
  active: () => boolean,
  feed: Readonly<Ref<HTMLElement | null>>,
) {
  const entries = shallowRef<TranscriptEntry[]>([])
  const state = ref<State>('loading')
  const before = ref<string | null>(null)
  const unread = ref(0)
  const verifiedOnly = ref(false)
  const skipped = ref(0)
  const live = ref(false)
  const hasNewer = ref(false)
  const busy = ref(false)
  const failed = ref<Read | null>(null)
  let after = ''
  let controller: AbortController | null = null
  let timer: ReturnType<typeof setTimeout> | undefined
  let mounted = false

  function atEnd() {
    const box = feed.value
    return !box || box.scrollHeight - box.clientHeight - box.scrollTop < 6
  }
  function scrollEnd() {
    const box = feed.value
    if (box) box.scrollTop = box.scrollHeight
    unread.value = 0
  }
  function scrolled() {
    if (!atEnd()) return
    const paused = unread.value >= FOLLOW_WINDOW
    unread.value = 0
    if (paused) schedule()
  }
  function stop() {
    clearTimeout(timer)
    controller?.abort()
    controller = null
    busy.value = false
  }
  function schedule() {
    clearTimeout(timer)
    if (
      !active() ||
      document.hidden ||
      (!live.value && !hasNewer.value) ||
      state.value !== 'ready' ||
      failed.value
    )
      return
    // The reader can stay on an old page indefinitely without retaining an unbounded live tail.
    if (unread.value >= FOLLOW_WINDOW) return
    timer = setTimeout(() => void read('newer'), hasNewer.value ? 0 : POLL_MS)
  }
  function cursorFor(direction: Read) {
    if (direction === 'earlier' && before.value) return { before: before.value }
    if (direction === 'newer' && after) return { after }
    return null
  }

  function updateStatus(direction: Read, page: Page) {
    // An earlier page says nothing about what remains after the newest cursor.
    // A closed session can still have several pages left to read.
    if (direction !== 'earlier' || page.state !== 'ready') {
      if (page.has_newer && (!page.after || (direction === 'newer' && page.after === after)))
        throw new Error('Transcript cursor did not advance')
      hasNewer.value = page.has_newer
      live.value = page.live
    }
    state.value = page.state
    if (direction === 'latest' || page.state !== 'ready') verifiedOnly.value = false
    if (page.visibility === 'verified_thread_only') verifiedOnly.value = true
    if (page.state !== 'ready') {
      entries.value = []
      before.value = null
      unread.value = 0
      skipped.value = 0
    }
  }

  async function display(direction: Read, page: Page, signal: AbortSignal) {
    updateStatus(direction, page)
    if (page.state !== 'ready') return
    if (direction === 'latest') {
      entries.value = page.entries
      before.value = page.before
      after = page.after
      skipped.value = page.skipped
      await nextTick()
      if (!signal.aborted) scrollEnd()
      return
    }
    const ids = new Set(entries.value.map((row) => row.id))
    const fresh = page.entries.filter((row) => !ids.has(row.id))
    skipped.value += page.skipped
    if (direction === 'earlier') {
      const box = feed.value
      const height = box?.scrollHeight ?? 0
      const top = box?.scrollTop ?? 0
      before.value = page.before
      entries.value = [...fresh, ...entries.value]
      await nextTick()
      if (box && !signal.aborted) box.scrollTop = top + box.scrollHeight - height
      return
    }
    const follow = atEnd()
    after = page.after
    entries.value = [...entries.value, ...fresh]
    if (!follow) unread.value += fresh.length
    await nextTick()
    if (follow && !signal.aborted) scrollEnd()
  }

  function finish(direction: Read) {
    controller = null
    busy.value = false
    // At the live edge another tail read supplies a valid backwards cursor for a fresh window.
    if (direction === 'newer' && !failed.value && entries.value.length > FOLLOW_WINDOW && atEnd())
      void read('latest', true)
    else schedule()
  }

  async function read(direction: Read, compact = false) {
    if (!mounted || !active() || busy.value) return
    clearTimeout(timer)
    failed.value = null
    // A retry can be interrupted by the details dialog or a hidden tab. Resume
    // the first page on return, even when the preceding attempt failed.
    if (direction === 'latest' && state.value !== 'ready') state.value = 'loading'
    const request = new AbortController()
    controller = request
    busy.value = true
    try {
      const page = await transcriptPage(target, cursorFor(direction), request.signal)
      if (request.signal.aborted) return
      if (compact && page.state === 'ready' && !atEnd()) return
      await display(direction, page, request.signal)
    } catch {
      if (request.signal.aborted) return
      failed.value = direction
      if (direction === 'latest' && !entries.value.length) state.value = 'failed'
    } finally {
      if (controller === request) finish(direction)
    }
  }
  function resume() {
    if (!mounted) return
    stop()
    if (!active() || document.hidden) return
    if (state.value === 'loading') void read('latest')
    else schedule()
  }

  function jump() {
    if (unread.value >= FOLLOW_WINDOW) void read('latest')
    else {
      scrollEnd()
      schedule()
    }
  }
  watch(active, resume)
  useEventListener(document, 'visibilitychange', resume)
  onMounted(() => {
    mounted = true
    resume()
  })
  onBeforeUnmount(() => {
    mounted = false
    stop()
  })
  return {
    entries,
    state,
    verifiedOnly,
    before,
    unread,
    skipped,
    hasNewer,
    busy,
    failed,
    read,
    jump,
    scrolled,
  }
}
