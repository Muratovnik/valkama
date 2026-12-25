/**
 * The find of a conversation, in place of the browser's.
 *
 * A conversation keeps in the page only the pages the reader came by, and the browser's find
 * answered «0 of 0» for a word said an hour earlier. So Ctrl+F (⌘F) here, or the glass in the
 * head, opens the conversation's own bar: the server looks through every message of the person
 * and of the agent (`transcript_find.py`), and the bar walks the messages that hold the words.
 * Going to one the page does not hold opens the conversation at it. What the tools ran and read
 * is not searched: a word of the talk drowned in it.
 *
 * A conversation is read from its end, so the first match is the nearest one above what is on
 * screen, and Enter goes up. The term is looked for as it is typed, from where the reader stood
 * when they began; a step moves that place. A match in a message shown by its first lines, or cut
 * by the page, opens the message, and it stays open, so the reader keeps their place in it.
 *
 * The keys are the conversation's that holds the focus, or the first on screen where none does.
 * A closed bar costs nothing.
 */
import { computed, nextTick, onBeforeUnmount, shallowRef, watch } from 'vue'
import type { Ref } from 'vue'

import { useDebounceFn, useEventListener, useMutationObserver } from '@vueuse/core'

import { entryPlace, visibleEdges } from '@/features/session-open/visibleRows.ts'

import { conversationFind } from '@/shared/api/sessionTranscriptApi.ts'
import type {
  TranscriptEntry,
  TranscriptMatch,
  TranscriptTarget,
} from '@/shared/api/sessionTranscriptApi.ts'
import { findKeyOf, pickedTerm } from '@/shared/lib/findKeys.ts'
import { stepMatch } from '@/shared/lib/findMatches.ts'
import { moveFocus } from '@/shared/lib/moveFocus.ts'
import { termOf } from '@/shared/lib/textFold.ts'
import { ownsWorkspaceKeys } from '@/shared/lib/workspaceKeys.ts'
import { paintFinds, unpaintFinds } from '@/shared/ui/findMarks.ts'
import { blockOf, rangesIn } from '@/shared/ui/findRanges.ts'
import { useLoadingPresence } from '@/shared/ui/loadingPresence.ts'
import { overlayTop, popupOpen } from '@/shared/ui/overlayStack.ts'

/** What every conversation on the page is found by, to tell whose the keys are. */
const CONVERSATION = '[data-conversation]'
/** A pause in typing that asks: each letter of a word would read the journal again. */
const TYPED_MS = 250
/** The server takes no longer term. */
const LONGEST = 200

interface ConversationFind {
  entries: Readonly<Ref<readonly TranscriptEntry[]>>
  target: TranscriptTarget
  view: Readonly<Record<'feed' | 'list' | 'root', Readonly<Ref<HTMLElement | null>>>>
  bar: () => { element: () => HTMLElement | null; takeFocus: () => void } | null
  /** Opens the conversation at one of its entries, by the cursor the server gave for it. */
  openAt: (from: string) => Promise<void>
  /** Tells the conversation where its reader stands now, before a scroll of its own says so. */
  tellPlace: () => void
}

const onScreen = (element: Element) => element.checkVisibility({ visibilityProperty: true })

export function useTranscriptFind({
  bar,
  entries,
  openAt,
  target,
  tellPlace,
  view,
}: ConversationFind) {
  const open = shallowRef(false)
  /** What is typed in the bar, kept while it is closed for the next opening. */
  const input = shallowRef('')
  const term = computed(() => (open.value ? termOf(input.value) : ''))
  const matches = shallowRef<readonly TranscriptMatch[]>([])
  const at = shallowRef(-1)
  const current = computed(() => matches.value[at.value]?.id ?? null)
  /** The messages a match was gone to in, which stand open to their end. */
  const opened = shallowRef<ReadonlySet<string>>(new Set())
  /** The term the matches are of; another one is still to be looked for. */
  const answered = shallowRef('')
  /** The term last sent: a step asks for it at once, and the pause then has nothing to ask. */
  let sent = ''
  const failed = shallowRef(false)
  const waiting = useLoadingPresence(() => Boolean(term.value) && answered.value !== term.value)
  const notice = computed(() => {
    if (failed.value) return 'failed'
    return waiting.shown.value ? 'reading' : undefined
  })
  /** The newest entry when the matches were read: with a newer one a step reads them again. */
  let readTo: string | undefined
  /** Where the reader stood when they began to type, or the match they stepped to. */
  let anchor = 0
  let returnTo: HTMLElement | null = null
  let controller: AbortController | null = null
  /** The match kept in the middle while pages come round it, until the reader takes the scroll. */
  let placing: string | null = null
  /** It was out of sight, so the feed moves for it; one in sight is left where it stands. */
  let moving = false
  let frame = 0
  const marks = {}

  /** Marks the drawn matches, and says where the current message's first one is. */
  function paint(): Range | null {
    const found = new Set(matches.value.map(({ id }) => id))
    const others: Range[] = []
    const mine: Range[] = []
    for (const row of view.list.value?.querySelectorAll<HTMLElement>('[data-transcript-entry]') ??
      []) {
      const id = row.dataset.transcriptEntry ?? ''
      const words = found.has(id) && row.querySelector('.message-text')
      if (words)
        (id === current.value ? mine : others).push(...rangesIn(words, term.value, blockOf))
    }
    paintFinds(marks, mine, others)
    return mine.at(0) ?? null
  }

  /** Whether the match stands whole in the feed, clear of the bar. */
  function inSight(range: Range, feed: HTMLElement) {
    const box = range.getBoundingClientRect()
    const frame = feed.getBoundingClientRect()
    const over = bar()?.element()?.getBoundingClientRect()
    const covered = over && box.top < over.bottom && box.right > over.left
    return box.height > 0 && !covered && box.top >= frame.top && box.bottom <= frame.bottom
  }

  /** Marks what is drawn, and brings the match being gone to into the middle. */
  function settle() {
    if (!term.value) return
    const range = paint()
    const feed = view.feed.value
    if (!placing || !feed) return
    if (placing !== current.value) {
      placing = null
      return
    }
    const row = view.list.value?.querySelector<HTMLElement>(
      `[data-transcript-entry="${CSS.escape(placing)}"]`,
    )
    if (range && !moving && inSight(range, feed)) {
      placing = null
      tellPlace()
      return
    }
    moving = true
    // Until the words themselves are drawn, as in a message still being read to its end, the
    // message stands for them.
    const box = (range ?? row)?.getBoundingClientRect()
    if (!box) return
    const middle = range ? (box.top + box.bottom) / 2 : box.top
    const { top } = feed.getBoundingClientRect()
    feed.scrollTop += middle - top - feed.clientHeight / (range ? 2 : 4)
    // The message opens to its end in this very frame: read as growth under a reader who follows
    // the end, that took them back from the word.
    tellPlace()
  }
  // Pages come over the match as it is brought in, and each is put in its place first.
  function soon() {
    cancelAnimationFrame(frame)
    frame = requestAnimationFrame(settle)
  }
  useMutationObserver(() => (term.value ? view.list.value : null), soon, {
    characterData: true,
    childList: true,
    subtree: true,
  })
  useEventListener(
    view.feed,
    ['wheel', 'touchmove', 'pointerdown', 'keydown'],
    () => (placing = null),
    {
      passive: true,
    },
  )

  /** Goes to the current match, opening the conversation at it where the page does not hold it. */
  async function reveal() {
    const match = matches.value[at.value]
    placing = match?.id ?? null
    moving = false
    if (match) {
      opened.value = new Set([...opened.value, match.id])
      if (!entries.value.some(({ id }) => id === match.id)) {
        moving = true
        await openAt(match.from)
      }
      await nextTick()
    }
    soon()
  }

  /** The newest match at the anchor or over it, or the first under it; they stand oldest first. */
  function nearest() {
    const over = matches.value.filter(({ id }) => entryPlace(id) <= anchor)
    return Math.max(0, over.length - 1)
  }

  /** Looks for the term, and stays on the message it stands on where that is asked. */
  async function look(stay = false) {
    controller?.abort()
    const wanted = term.value
    sent = wanted
    const request = new AbortController()
    controller = request
    failed.value = false
    const held = stay ? current.value : null
    readTo = entries.value.at(-1)?.id
    try {
      const answer = wanted
        ? await conversationFind(target, input.value.trim().slice(0, LONGEST), request.signal)
        : { matches: [] }
      if (request.signal.aborted) return
      matches.value = answer.matches
      const kept = matches.value.findIndex(({ id }) => id === held)
      at.value = kept < 0 && matches.value.length ? nearest() : kept
      answered.value = wanted
      if (!stay) await reveal()
    } catch {
      if (request.signal.aborted) return
      matches.value = []
      at.value = -1
      answered.value = wanted
      failed.value = true
    }
  }
  const typed = useDebounceFn(() => {
    if (sent !== term.value) void look()
  }, TYPED_MS)
  function type(text: string) {
    input.value = text
    void (term.value ? typed() : look())
  }

  async function step(by: 1 | -1) {
    if (failed.value || answered.value !== term.value) {
      await look()
      return
    }
    if (readTo !== entries.value.at(-1)?.id) await look(true)
    const next = stepMatch(matches.value.length, at.value, by)
    if (next < 0) return
    at.value = next
    anchor = entryPlace(matches.value[next].id)
    await reveal()
  }

  watch([term, current], () => (term.value ? soon() : unpaintFinds(marks)), { flush: 'post' })
  onBeforeUnmount(() => {
    controller?.abort()
    cancelAnimationFrame(frame)
    unpaintFinds(marks)
  })

  function show() {
    const active = document.activeElement
    if (
      active instanceof HTMLElement &&
      active !== document.body &&
      !bar()?.element()?.contains(active)
    )
      returnTo = active
    const edges = visibleEdges(view.feed.value, view.list.value)
    anchor = edges ? entryPlace(edges[1]) : Number.POSITIVE_INFINITY
    const text = pickedTerm()
    if (text) input.value = text
    open.value = true
    void nextTick(() => bar()?.takeFocus())
    if (term.value) void look()
  }

  function close() {
    open.value = false
    controller?.abort()
    placing = null
    answered.value = ''
    sent = ''
    moveFocus(returnTo?.isConnected ? returnTo : view.feed.value, { preventScroll: true })
    returnTo = null
  }

  /** Whether this conversation is the one the keys are for, with nothing lying over it. */
  function inCharge() {
    const root = view.root.value
    if (!root || !ownsWorkspaceKeys(root) || overlayTop() !== null || popupOpen()) return false
    if (!onScreen(root)) return false
    const holder =
      document.activeElement?.closest(CONVERSATION) ??
      [...document.querySelectorAll(CONVERSATION)].find((one) => onScreen(one))
    return holder === root
  }
  useEventListener(globalThis, 'keydown', (event: KeyboardEvent) => {
    const asked = findKeyOf(event)
    if (!asked || !inCharge()) return
    event.preventDefault()
    if (asked === 'open' || !open.value) {
      show()
      return
    }
    void step(asked === 'previous' ? 1 : -1)
  })

  return {
    at,
    close,
    input,
    notice,
    open,
    opened,
    searching: computed(
      () => term.value !== '' && (answered.value === term.value || waiting.shown.value),
    ),
    show,
    step,
    total: computed(() => matches.value.length),
    type,
  }
}
