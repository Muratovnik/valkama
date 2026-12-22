import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import type { Ref } from 'vue'

import { useEventListener, useMutationObserver, useResizeObserver } from '@vueuse/core'

import { transcriptPage } from '@/shared/api/sessionTranscriptApi.ts'
import type {
  TranscriptChild,
  TranscriptEntry,
  TranscriptTarget,
} from '@/shared/api/sessionTranscriptApi.ts'
import { MINUTE_MS, useMinuteClock } from '@/shared/lib/useMinuteClock.ts'

type Page = Awaited<ReturnType<typeof transcriptPage>>
type Read = 'latest' | 'earlier' | 'newer'
type State = 'loading' | 'ready' | 'failed' | 'unavailable' | 'reset'
interface ReadingPosition {
  offset: number
  row: HTMLElement
  scroll: number
}
const POLL_MS = 3000
const FOLLOW_WINDOW = 240
const PRELOAD_PX = 96

// History can be long. Find the first visible entry without measuring the entire list.
function firstVisible(rows: HTMLCollection, top: number) {
  let start = 0
  let end = rows.length
  while (start < end) {
    const mid = Math.floor((start + end) / 2)
    if (rows[mid].getBoundingClientRect().bottom <= top) start = mid + 1
    else end = mid
  }
  const row = rows.item(start)
  return row instanceof HTMLElement ? row : null
}

export function useTranscriptHistory(
  target: TranscriptTarget,
  active: () => boolean,
  feed: Readonly<Ref<HTMLElement | null>>,
  list: Readonly<Ref<HTMLOListElement | null>>,
) {
  const entries = shallowRef<TranscriptEntry[]>([])
  const children = shallowRef<TranscriptChild[]>([])
  const name = shallowRef<Page['name']>()
  const state = ref<State>('loading')
  let before: string | null = null
  const prepending = ref(false)
  const manualHistory = ref(false)
  const unread = ref(0)
  const away = ref(false)
  const verifiedOnly = ref(false)
  const skipped = ref(0)
  /** The newest page or one after it skipped a record. A skip in an earlier page hides no result. */
  const tailGap = ref(false)
  const live = ref(false)
  const hasNewer = ref(false)
  const busy = ref(false)
  const failed = ref<Read | null>(null)
  const now = useMinuteClock()
  const tailReadAt = ref(0)
  // A partial, skipped or paused tail cannot establish that a call still has no result.
  const tailRead = computed(
    () => !failed.value && !hasNewer.value && !tailGap.value && unread.value < FOLLOW_WINDOW,
  )
  const current = computed(() => live.value && tailRead.value)
  const tool = computed(() => {
    if (!tailReadAt.value || !tailRead.value) return null
    const entry = entries.value.at(-1)
    if (entry?.kind !== 'tool' || entry.status || !entry.at) return null
    const at = Date.parse(entry.at)
    const age = Math.max(now.value, tailReadAt.value) - at
    // The page carries only the tool's description. Arguments require an
    // explicit request for its detail token, even in a live conversation.
    return age >= 0 && age < MINUTE_MS
      ? { at, name: entry.name ?? '', description: entry.text }
      : null
  })
  let after = ''
  let controller: AbortController | null = null
  let timer: ReturnType<typeof setTimeout> | undefined
  let mounted = false
  let reading: (ReadingPosition & { width: number }) | null = null
  let disclosure: ReadingPosition | null = null

  // The disclosure and its remote input and output can each grow on a later
  // frame. Keep the chosen button at the same reading edge until the reader
  // scrolls, closes it or explicitly returns to the end.
  useEventListener(
    feed,
    'click',
    (event) => {
      const box = feed.value
      const row =
        event.target instanceof Element &&
        event.target.closest<HTMLElement>('button[aria-expanded][aria-controls]')
      if (!box || !row) return
      disclosure =
        row.getAttribute('aria-expanded') === 'false'
          ? {
              row,
              offset: row.getBoundingClientRect().top - box.getBoundingClientRect().top,
              scroll: box.scrollTop,
            }
          : null
    },
    { capture: true },
  )

  function heldDisclosure() {
    if (
      disclosure &&
      (disclosure.scroll !== feed.value?.scrollTop ||
        !list.value?.contains(disclosure.row) ||
        disclosure.row.closest('[hidden]'))
    )
      disclosure = null
    return disclosure
  }

  function rememberReading(box: HTMLElement) {
    const rows = list.value?.children
    if (!rows) return null
    const top = box.getBoundingClientRect().top
    // scrollIntoView aligns the entry to the padded reading edge. The previous
    // entry can still have a fraction of a pixel above that edge after rounding.
    const edge = top + (Number.parseFloat(getComputedStyle(box).scrollPaddingTop) || 0)
    let row = firstVisible(rows, edge)
    if (row?.dataset.transcriptGroup) {
      const calls = row.querySelector('ol')
      if (calls && !calls.closest('[hidden]') && calls.getBoundingClientRect().top <= edge)
        row = firstVisible(calls.children, edge) ?? row
    }
    return row
      ? {
          row,
          offset: row.getBoundingClientRect().top - top,
          scroll: box.scrollTop,
          width: box.clientWidth,
        }
      : null
  }

  function atEnd() {
    const box = feed.value
    return !box || box.scrollHeight - box.clientHeight - box.scrollTop < 6
  }
  function following() {
    return atEnd() && !heldDisclosure()
  }
  function scrollEnd() {
    const box = feed.value
    if (box) box.scrollTop = box.scrollHeight
    disclosure = null
    reading = null
    away.value = false
    unread.value = 0
  }
  // A short page may have no scrollbar. Check again on resize and when a
  // request settles, including a live update that was pending at the top.
  function needsHistory() {
    const box = feed.value
    return (
      mounted &&
      active() &&
      !document.hidden &&
      state.value === 'ready' &&
      before &&
      !manualHistory.value &&
      !failed.value &&
      !busy.value &&
      box &&
      box.clientHeight > 0 &&
      box.scrollTop <= PRELOAD_PX &&
      (!atEnd() || box.scrollTop <= 0)
    )
  }
  function scrolled() {
    if (!active() || document.hidden || !feed.value?.clientHeight) return
    heldDisclosure()
    if (needsHistory()) void read('earlier')
    away.value = !atEnd()
    reading = away.value ? rememberReading(feed.value) : null
    if (away.value) return
    const paused = unread.value >= FOLLOW_WINDOW
    unread.value = 0
    if (paused) schedule()
  }
  function stop() {
    clearTimeout(timer)
    controller?.abort()
    controller = null
    busy.value = false
    prepending.value = false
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
    if (direction === 'earlier' && before) return { before }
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
      tailReadAt.value = Date.now()
    }
    state.value = page.state
    if (page.name) name.value = page.name
    if (page.state !== 'ready') children.value = []
    else if (direction !== 'earlier') children.value = page.children ?? []
    if (direction === 'latest' || page.state !== 'ready') verifiedOnly.value = false
    if (page.visibility === 'verified_thread_only') verifiedOnly.value = true
    if (page.state !== 'ready') {
      entries.value = []
      manualHistory.value = false
      before = null
      reading = null
      disclosure = null
      away.value = false
      unread.value = 0
      skipped.value = 0
    }
  }

  async function prepend(page: Page, fresh: TranscriptEntry[], signal: AbortSignal) {
    const box = feed.value
    const first = list.value?.firstElementChild
    const height = box?.scrollHeight ?? 0
    const top = box?.scrollTop ?? 0
    const anchor = box && rememberReading(box)
    before = page.before
    entries.value = [...fresh, ...entries.value]
    await nextTick()
    if (!box || signal.aborted) return
    const held = heldDisclosure()
    if (held) restore(box, held)
    else if (anchor && list.value?.contains(anchor.row)) restore(box, anchor)
    else box.scrollTop = top + box.scrollHeight - height
    // A group at the reading edge can absorb an entire page without
    // pushing the reader down. Let the reader ask for the next page.
    manualHistory.value = Boolean(
      before &&
      first?.hasAttribute('data-transcript-group') &&
      list.value?.firstElementChild === first &&
      (box.scrollHeight <= height || held),
    )
  }

  async function display(direction: Read, page: Page, signal: AbortSignal) {
    if (direction === 'earlier' && page.state === 'ready' && page.before && page.before === before)
      throw new Error('Transcript cursor did not advance')
    updateStatus(direction, page)
    if (page.state !== 'ready') return
    if (direction === 'latest') {
      entries.value = page.entries
      manualHistory.value = false
      before = page.before
      after = page.after
      skipped.value = page.skipped
      tailGap.value = page.skipped > 0
      await nextTick()
      if (!signal.aborted) scrollEnd()
      return
    }
    const ids = new Set(entries.value.map((row) => row.id))
    const fresh = page.entries.filter((row) => !ids.has(row.id))
    skipped.value += page.skipped
    if (direction === 'earlier') {
      await prepend(page, fresh, signal)
      return
    }
    if (page.skipped) tailGap.value = true
    const follow = following()
    after = page.after
    entries.value = [...entries.value, ...fresh]
    if (!follow) unread.value += fresh.length
    await nextTick()
    if (follow && !signal.aborted && !heldDisclosure()) scrollEnd()
  }

  function finish(direction: Read) {
    controller = null
    busy.value = false
    prepending.value = false
    if (needsHistory()) {
      void read('earlier')
      return
    }
    // At the live edge another tail read supplies a valid backwards cursor for a fresh window.
    if (
      direction === 'newer' &&
      !failed.value &&
      entries.value.length > FOLLOW_WINDOW &&
      following()
    )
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
    prepending.value = direction === 'earlier'
    try {
      const page = await transcriptPage(target, cursorFor(direction), request.signal)
      if (request.signal.aborted) return
      if (compact && page.state === 'ready' && !following()) return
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
    // Do not revive a stale tool label while returning from a hidden or covered page.
    tailReadAt.value = 0
    stop()
    if (!active() || document.hidden) return
    if (state.value === 'loading') void read('latest')
    else {
      layoutChanged()
      if (!busy.value) schedule()
    }
  }

  function jump() {
    // Following the tail takes priority over a read started by scrolling up.
    if (prepending.value) stop()
    if (unread.value >= FOLLOW_WINDOW) void read('latest')
    else {
      scrollEnd()
      schedule()
    }
  }
  function restore(box: HTMLElement, anchor: ReadingPosition) {
    box.scrollTop +=
      anchor.row.getBoundingClientRect().top - box.getBoundingClientRect().top - anchor.offset
    anchor.scroll = box.scrollTop
  }
  // An earlier call can replace its loading text with a full output between
  // frames. Restore the selected button before the next frame, without waiting
  // for a resize (the list can even stay the same height).
  useMutationObserver(
    list,
    () => {
      if (!disclosure || !active() || document.hidden) return
      const box = feed.value
      const held = heldDisclosure()
      if (held && box?.clientHeight) restore(box, held)
    },
    { childList: true, subtree: true },
  )
  // A new toolbar, branch summary or status can shrink the feed while the
  // reader is following the tail. A layout change is not a request to pause.
  function layoutChanged() {
    const box = feed.value
    if (!active() || document.hidden || !box?.clientHeight || state.value !== 'ready') return
    const held = heldDisclosure()
    if (held) restore(box, held)
    else if (!away.value && !prepending.value) scrollEnd()
    else if (
      reading &&
      (box.clientWidth !== reading.width || box.scrollTop === reading.scroll) &&
      list.value?.contains(reading.row)
    ) {
      restore(box, reading)
    }
    scrolled()
  }
  useResizeObserver([feed, list], layoutChanged)
  // A native Home animation can keep moving after an immediate Go to latest.
  useEventListener(feed, 'keydown', (event) => {
    const box = feed.value
    if (!box || event.target !== box || event.key !== 'Home' || event.defaultPrevented) return
    if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return
    event.preventDefault()
    box.scrollTop = 0
  })
  watch(active, resume, { flush: 'post' })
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
    live,
    current,
    tool,
    children,
    name,
    state,
    verifiedOnly,
    prepending,
    manualHistory,
    away,
    unread,
    skipped,
    hasNewer,
    busy,
    failed,
    read,
    jump,
    rememberReading,
    scrolled,
  }
}
