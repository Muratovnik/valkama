import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import type { Ref } from 'vue'

import { useEventListener, useResizeObserver } from '@vueuse/core'

import { toolKind } from '@/features/session-open/toolWords.ts'
import { useReadingPlace } from '@/features/session-open/useReadingPlace.ts'

import { transcriptPage } from '@/shared/api/sessionTranscriptApi.ts'
import type {
  TranscriptChild,
  TranscriptEntry,
  TranscriptTarget,
} from '@/shared/api/sessionTranscriptApi.ts'
import { MINUTE_MS, useMinuteClock } from '@/shared/lib/useMinuteClock.ts'

type Page = Awaited<ReturnType<typeof transcriptPage>>
type Read = 'latest' | 'earlier' | 'newer' | 'place'
type State = 'loading' | 'ready' | 'failed' | 'unavailable' | 'reset'
const POLL_MS = 3000
const EDGE_PX = 6
const FOLLOW_WINDOW = 240
/** More than a followed conversation keeps before it is read afresh from its end. */
const KEPT_ENTRIES = 1500
/** Older entries are asked for while this much of the loaded ones still stands above. */
const PRELOAD_PX = 700
/**
 * Pages read in a row with no sign from the reader. A run of calls folds many pages into one
 * line, so a conversation that is mostly work takes a hundred and more to fill the room above;
 * past this many the reader is asked.
 */
const PAGES_IN_A_ROW = 300

export function useTranscriptHistory(
  target: TranscriptTarget,
  active: () => boolean,
  feed: Readonly<Ref<HTMLElement | null>>,
  list: Readonly<Ref<HTMLOListElement | null>>,
) {
  const entries = shallowRef<TranscriptEntry[]>([])
  const children = shallowRef<TranscriptChild[]>([])
  const state = ref<State>('loading')
  /** Where the page before the oldest entry loaded starts, while there is one. */
  const before = ref<string | null>(null)
  const hasEarlier = computed(() => Boolean(before.value))
  const prepending = ref(false)
  /** The room above is still not filled after as many pages as are read unasked. */
  const paused = ref(false)
  /** Opened at an earlier place: what follows is loaded as the reader comes to it. */
  const detached = ref(false)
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
    // A question stands until it is answered; any other call is news for a minute.
    return age >= 0 && (age < MINUTE_MS || toolKind(entry.name) === 'ask')
      ? { at, name: entry.name ?? '', description: entry.text }
      : null
  })
  let after = ''
  let place = ''
  let inARow = 0
  let controller: AbortController | null = null
  let timer: ReturnType<typeof setTimeout> | undefined
  let mounted = false
  let reading: ReturnType<typeof rememberReading> = null
  /** Where the opened conversation was put, until the reader or another read moves it. */
  let opening: number | null = 0
  const { heldDisclosure, release, rememberReading, restore } = useReadingPlace(
    feed,
    list,
    () => active() && !document.hidden,
  )

  function atEnd() {
    const box = feed.value
    return !box || box.scrollHeight - box.clientHeight - box.scrollTop < EDGE_PX
  }
  function following() {
    return !detached.value && atEnd() && !heldDisclosure()
  }
  function scrollEnd() {
    const box = feed.value
    if (box) box.scrollTop = box.scrollHeight
    release()
    reading = null
    away.value = false
    unread.value = 0
  }
  /** The first row of the answer the newest page ends with, once that answer has ended its turn. */
  function finishedAnswer() {
    const rows = entries.value
    let first = rows.length
    while (rows[first - 1]?.final) first -= 1
    const id = rows[first]?.id
    return id && list.value?.querySelector(`[data-transcript-entry="${CSS.escape(id)}"]`)
  }
  /** A finished answer that starts above the end's view is read from its first line. */
  function scrollOpening() {
    scrollEnd()
    const box = feed.value
    const answer = finishedAnswer()
    if (!box) return
    if (answer) {
      const above =
        answer.getBoundingClientRect().top -
        box.getBoundingClientRect().top -
        (Number.parseFloat(getComputedStyle(box).scrollPaddingTop) || 0)
      if (above < 0) {
        box.scrollTop += above
        reading = rememberReading(box)
        away.value = !atEnd()
      }
    }
    opening = box.scrollTop
  }
  /** The feed, while another page of it could be read now. */
  function readable() {
    const box = feed.value
    const idle = state.value === 'ready' && !failed.value && !busy.value
    return mounted && active() && !document.hidden && idle && box?.clientHeight ? box : null
  }
  // A short page may have no scrollbar. Check again on resize and when a
  // request settles, including a live update that was pending at the top.
  function needsHistory() {
    const box = readable()
    if (!before.value || !box || box.scrollTop > PRELOAD_PX) return false
    paused.value = inARow >= PAGES_IN_A_ROW
    return !paused.value
  }
  function needsNewer() {
    const box = detached.value && hasNewer.value && readable()
    return box && box.scrollHeight - box.clientHeight - box.scrollTop <= PRELOAD_PX
  }
  /** Reads the side the reader has come near, if either is not loaded yet. */
  function readAhead() {
    const direction = (needsHistory() && 'earlier') || (needsNewer() && 'newer')
    if (direction) void read(direction)
    return Boolean(direction)
  }
  function scrolled() {
    const box = feed.value
    if (!active() || document.hidden || !box?.clientHeight) return
    heldDisclosure()
    if (opening !== null && Math.abs(box.scrollTop - opening) > 1) opening = null
    if (box.scrollTop > PRELOAD_PX) inARow = 0
    readAhead()
    away.value = detached.value || !atEnd()
    reading = away.value ? rememberReading(box) : null
    if (away.value) return
    const held = unread.value >= FOLLOW_WINDOW
    unread.value = 0
    if (held) schedule()
  }
  // At the top edge a wheel or a key moves nothing, so no scroll says the reader wants more. A
  // press is not such a sign: entries arriving under it would move what is being pressed.
  for (const sign of ['wheel', 'touchmove', 'keydown'] as const)
    useEventListener(
      feed,
      sign,
      () => {
        inARow = 0
        if (paused.value) readAhead()
      },
      { passive: true },
    )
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
      detached.value ||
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
    if (direction === 'place') return { after: place }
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
    if (page.state !== 'ready') children.value = []
    else if (direction !== 'earlier') children.value = page.children ?? []
    if (direction === 'latest' || page.state !== 'ready') verifiedOnly.value = false
    if (page.visibility === 'verified_thread_only') verifiedOnly.value = true
    if (page.state !== 'ready') {
      entries.value = []
      paused.value = false
      detached.value = false
      before.value = null
      reading = null
      release()
      away.value = false
      unread.value = 0
      skipped.value = 0
    }
  }

  async function prepend(page: Page, fresh: TranscriptEntry[], signal: AbortSignal) {
    const box = feed.value
    const height = box?.scrollHeight ?? 0
    const top = box?.scrollTop ?? 0
    const anchor = box && rememberReading(box)
    before.value = page.before
    entries.value = [...fresh, ...entries.value]
    await nextTick()
    if (!box || signal.aborted) return
    const held = heldDisclosure()
    if (held) restore(box, held)
    else if (anchor && list.value?.contains(anchor.row)) restore(box, anchor)
    else box.scrollTop = top + box.scrollHeight - height
  }

  /** Shows a page in place of what was loaded: the newest, or the one at a chosen entry. */
  async function replace(direction: 'latest' | 'place', page: Page, signal: AbortSignal) {
    entries.value = page.entries
    paused.value = false
    detached.value = direction === 'place' && page.has_newer
    before.value = page.before
    after = page.after
    skipped.value = page.skipped
    tailGap.value = page.skipped > 0
    unread.value = 0
    await nextTick()
    const box = feed.value
    if (signal.aborted) return
    if (direction === 'latest' && opening !== null) scrollOpening()
    else if (direction === 'latest') scrollEnd()
    else if (box) {
      box.scrollTop = 0
      release()
      reading = rememberReading(box)
      away.value = detached.value || !atEnd()
    }
  }

  async function display(direction: Read, page: Page, signal: AbortSignal) {
    if (
      direction === 'earlier' &&
      page.state === 'ready' &&
      page.before &&
      page.before === before.value
    )
      throw new Error('Transcript cursor did not advance')
    updateStatus(direction, page)
    if (page.state !== 'ready') return
    if (direction === 'latest' || direction === 'place') {
      await replace(direction, page, signal)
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
    if (fresh.length) opening = null
    after = page.after
    entries.value = [...entries.value, ...fresh]
    if (detached.value) detached.value = page.has_newer
    else if (!follow) unread.value += fresh.length
    await nextTick()
    if (follow && !signal.aborted && !heldDisclosure()) scrollEnd()
  }

  function finish(direction: Read) {
    controller = null
    busy.value = false
    prepending.value = false
    if (direction === 'earlier') inARow++
    if (readAhead()) return
    // At the live edge another tail read supplies a valid backwards cursor for a fresh window.
    if (
      direction === 'newer' &&
      !failed.value &&
      entries.value.length > KEPT_ENTRIES &&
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
    opening = null
    // Following the tail takes priority over a read started by scrolling up.
    if (busy.value) stop()
    if (detached.value || unread.value >= FOLLOW_WINDOW) void read('latest')
    else {
      scrollEnd()
      schedule()
    }
  }
  /** Opens the conversation at one of its entries, by the cursor the server gave for it. */
  async function openAt(from: string) {
    stop()
    place = from
    opening = null
    inARow = 0
    await read('place')
  }
  // A new toolbar, branch summary or status can shrink the feed while the
  // reader is following the tail. A layout change is not a request to pause.
  function layoutChanged() {
    const box = feed.value
    if (!active() || document.hidden || !box?.clientHeight || state.value !== 'ready') return
    const held = heldDisclosure()
    if (held) restore(box, held)
    else if (!away.value && !prepending.value) {
      if (opening !== null && Math.abs(box.scrollTop - opening) <= 1) scrollOpening()
      else scrollEnd()
    } else if (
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
    state,
    verifiedOnly,
    prepending,
    paused,
    detached,
    openAt,
    hasEarlier,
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
