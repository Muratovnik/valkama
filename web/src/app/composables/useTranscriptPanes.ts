import {
  computed,
  nextTick,
  onScopeDispose,
  ref,
  shallowReactive,
  shallowRef,
  useTemplateRef,
} from 'vue'

import type { TranscriptLink } from '@/app/composables/useTranscriptLinks.ts'
import { router } from '@/app/router.ts'

import { commitName } from '@/widgets/work-item-inspector/utils/commitWords.ts'

import { moveFocus } from '@/shared/lib/moveFocus.ts'

export function linkIdentity(link: TranscriptLink) {
  let parts
  if (link.kind === 'item') parts = [link.item.reference, link.item.space_ref.data_scope_id]
  else if (link.kind === 'commit') parts = [link.commit.repository, link.commit.hash]
  else parts = [link.document.project, link.document.path, link.document.suffix]
  return JSON.stringify([link.kind, ...parts])
}
export function linkLabel(link: TranscriptLink) {
  if (link.kind === 'item') return link.item.reference
  if (link.kind === 'document') return link.document.path
  return commitName(link.commit)
}

interface View {
  readonly dirty: boolean
  close: () => void
}
interface Tab {
  key: string
  label: string
  link: TranscriptLink
  pinned: boolean
  trigger: HTMLElement | null
}

/**
 * The conversation stays mounted. A link reuses the unpinned preview, while a pinned
 * view or a card with an unsent draft keeps its own reader and scroll position.
 */
export function useTranscriptPanes() {
  const tabs = shallowRef<Tab[]>([])
  const views = new Map<string, View>()
  const selection = ref('')
  const tab = computed(() => tabs.value.find((row) => row.key === selection.value))
  const heading = useTemplateRef<HTMLElement>('heading')
  const leading = ref(false)
  const stacked = ref(true)
  const behind = ref(false)
  let serial = 0
  let origin: HTMLElement | null = null

  function register(key: string, view: View | null) {
    if (view) views.set(key, view)
    else views.delete(key)
  }

  // The address continues to identify the underlying page. Only the fact that a
  // pane was opened enters history. No path, session or draft is put there.
  const marker = crypto.randomUUID()
  const atPane = () => window.history.state?.linkedReader === marker
  function enter() {
    const { path, query, hash } = router.currentRoute.value
    void router.push({ path, query, hash, force: true, state: { linkedReader: marker } })
  }

  function focusPane() {
    void nextTick(() => moveFocus(heading.value, { preventScroll: true }))
  }

  function select(key: string, focus = true) {
    behind.value = false
    selection.value = key
    if (focus) focusPane()
  }

  function returnToChat() {
    behind.value = true
    restoreFocus(tab.value?.trigger)
  }

  function restoreFocus(trigger: HTMLElement | null | undefined) {
    void nextTick(() => {
      if (trigger?.isConnected) moveFocus(trigger, { preventScroll: true })
    })
  }

  function open(link: TranscriptLink, from: HTMLElement | null) {
    const destination = linkIdentity(link)
    const trigger = from?.closest('[data-transcript-active]') ? from : origin
    if (trigger) keepReadingPlace(trigger)
    origin = trigger
    const known = tabs.value.find((row) => linkIdentity(row.link) === destination)
    if (known) {
      known.trigger = trigger
      select(known.key)
      return
    }
    const key = String(++serial)
    const next = shallowReactive({ key, label: linkLabel(link), link, pinned: false, trigger })
    if (!tabs.value.length) enter()
    const previous = tabs.value.filter((row) => {
      if (views.get(row.key)?.dirty) row.pinned = true
      return row.pinned
    })
    tabs.value = [...previous, next]
    select(key)
  }

  function navigate(key: string, link: TranscriptLink) {
    const row = tabs.value.find((entry) => entry.key === key)
    if (!row) return
    row.link = link
    row.label = linkLabel(link)
  }

  function remove(key: string) {
    const current = tab.value
    if (!current || current.key !== key) return
    if (current.trigger) keepReadingPlace(current.trigger)
    tabs.value = tabs.value.filter((row) => row.key !== key)
    const previous = tabs.value.at(-1)
    if (previous) {
      select(previous.key)
      if (!atPane()) enter()
      return
    }
    selection.value = ''
    behind.value = false
    if (atPane()) router.back()
    restoreFocus(current.trigger)
  }

  function close() {
    const current = tab.value
    if (!current) return
    const view = views.get(current.key)
    if (view?.dirty) {
      if (behind.value) select(current.key)
      if (!atPane()) enter()
    }
    if (view) view.close()
    else remove(current.key)
  }

  onScopeDispose(
    router.afterEach((to, from, failure) => {
      if (!failure && to.fullPath === from.fullPath && tab.value && !atPane()) close()
    }),
  )

  return {
    behind,
    close,
    leading,
    navigate,
    open,
    register,
    remove,
    returnToChat,
    select,
    stacked,
    tab,
    tabs,
  }
}

/** Reflow above the press can move it by many lines when the second pane arrives. */
function keepReadingPlace(trigger: HTMLElement) {
  const feed = trigger.closest<HTMLElement>('[role="region"]')
  if (!feed || !trigger.isConnected) return
  const y = trigger.getBoundingClientRect().top
  const within = feed.getBoundingClientRect()
  if (y < within.top || y > within.bottom) return
  requestAnimationFrame(() => {
    if (trigger.isConnected) feed.scrollTop += trigger.getBoundingClientRect().top - y
  })
}
