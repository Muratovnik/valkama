import { computed, reactive, ref, shallowRef, watch } from 'vue'

import { useInputRequests } from '@/features/input-requests/composables/useInputRequests.ts'
import type { RequestSource } from '@/features/input-requests/composables/useInputRequests.ts'
import { holdsDraft } from '@/features/input-requests/utils/answerChange.ts'
import { waitingTab } from '@/features/input-requests/utils/inboxTabs.ts'
import type { InboxTab } from '@/features/input-requests/utils/inboxTabs.ts'
import { requestIdentity } from '@/features/input-requests/utils/requestIdentity.ts'
import { hasDraft } from '@/features/input-requests/utils/validateAnswers.ts'
import type { RequestDraft } from '@/features/input-requests/utils/validateAnswers.ts'

import type { QuestionScope } from '@/shared/api/inputRequestApi.ts'
import type { InputRequestEntry } from '@/shared/api/inputRequestModel.ts'
import type { ChoiceOption } from '@/shared/ui/choiceControls.ts'
import type { MenuEntry } from '@/shared/ui/menuEntries.ts'

/** What the window asks of the list on show (`RequestList`), which is not there before its code. */
export interface ShownList {
  kindOptions: readonly ChoiceOption[]
  menuEntries: readonly MenuEntry[]
  multiple: boolean
  navigationCount: number
  expectRefresh: () => void
  holdsFocus: (entry: InputRequestEntry) => boolean
  holdsReader: (entry: InputRequestEntry) => boolean
  seesAnswer: (entry: InputRequestEntry) => boolean
}

/**
 * What «Needs my answer» holds, apart from the frame it is shown in: the reads, the drafts and
 * the tab. It lives as long as its host does, so closing the frame costs no typed word, and the
 * rail's count goes on while nothing of it is drawn. `RequestInbox` draws it.
 *
 * The rail's count is always every space's: a second reader keeps it while the list is narrowed.
 */
export function useInbox(host: {
  /**
   * The sessions waiting in their client as the live stream has them, null before it says
   * anything. A change reads the list
   * again, so a question asked or answered in a client is not left to the next poll.
   */
  asking: () => string | null
  open: () => boolean
  scope: () => QuestionScope | null
}) {
  /** The list on show; until its code is resident it holds nothing a reader is in. */
  const list = shallowRef<Partial<ShownList> | null>(null)
  const drafts = ref<Record<string, RequestDraft>>({})
  const tab = ref<InboxTab>('answer')
  const sequence = ref(false)
  const kindTab = ref('all')
  const pinnedRequest = ref('')

  /** A question answered elsewhere stays while it holds something typed, chosen or focused here. */
  const holding = (entry: InputRequestEntry) =>
    holdsDraft(entry.request, drafts.value[requestIdentity(entry)]) ||
    (list.value?.holdsFocus?.(entry) ?? false)
  /**
   * A question that stopped waiting is put aside under «Answered» at the first read after which
   * it holds nothing typed or chosen, no form of a change stands open in it, and neither the
   * pointer nor the keyboard is in it or after it in the list, which it would move from under
   * them.
   */
  function settles(entry: InputRequestEntry) {
    const draft = drafts.value[requestIdentity(entry)]
    const kept = Boolean(draft && (draft.changing !== null || hasDraft(draft)))
    return !kept && !(list.value?.holdsReader?.(entry) ?? false)
  }
  const inList = computed(() => tab.value === 'answer' || tab.value === 'accept')
  const seesAnswer = (entry: InputRequestEntry) =>
    host.open() &&
    inList.value &&
    document.visibilityState !== 'hidden' &&
    Boolean(list.value?.seesAnswer?.(entry))
  const everywhere = reactive(
    useInputRequests(
      () => 'all',
      holding,
      settles,
      (entry) => !host.scope() && seesAnswer(entry),
    ),
  )
  const within = reactive(useInputRequests(() => host.scope(), holding, settles, seesAnswer))
  /** The reader the list shows: the space's while the window is narrowed to one. */
  const shown = computed(() => (host.scope() ? within : everywhere))

  /** The owner's answers of the last day, read only once their fold is opened. */
  const answeredOpen = ref(false)
  const day = reactive(
    useInputRequests((): RequestSource =>
      host.open() && answeredOpen.value ? { answered: host.scope() ?? 'all' } : null,
    ),
  )
  const dismissed = ref(new Set<string>())
  const isSettled = (entry: InputRequestEntry) => requestIdentity(entry) in shown.value.settled
  const inPlace = computed(() => shown.value.entries.filter((entry) => !isSettled(entry)))
  const answered = computed(() => {
    const here = new Set(shown.value.entries.map((entry) => requestIdentity(entry)))
    const earlier = day.entries.filter((entry) => {
      const key = requestIdentity(entry)
      // An agent's own answer is read and questioned in Agent decisions.
      return entry.request.by_person === true && !here.has(key) && !dismissed.value.has(key)
    })
    return [...shown.value.entries.filter((entry) => isSettled(entry)), ...earlier].sort((a, b) =>
      (b.request.resolved_at ?? '').localeCompare(a.request.resolved_at ?? ''),
    )
  })
  const waitingEntries = computed(() =>
    shown.value.entries.filter((entry) => shown.value.waits(entry)),
  )
  const waiting = computed(
    () => new Set(waitingEntries.value.map((entry) => requestIdentity(entry))),
  )
  const questions = computed(() => {
    const accept = waitingEntries.value.filter((entry) => waitingTab(entry) === 'accept').length
    return { accept, answer: waitingEntries.value.length - accept }
  })
  /** How many wait in each of the two tabs, the sessions among what to answer. */
  const counts = computed(() => ({
    ...questions.value,
    answer: questions.value.answer + shown.value.sessions.length,
  }))
  /**
   * How many questions the way through them goes over. The list knows; until its code is here,
   * the count known already keeps the way's room in the head, which would otherwise come with
   * the list and move everything under it.
   */
  const steps = computed(() => {
    if (tab.value !== 'answer' && tab.value !== 'accept') return 0
    return list.value?.navigationCount ?? (sequence.value ? 0 : questions.value[tab.value])
  })
  /** The sessions waiting could not be read, though the questions were. */
  const sessionsUnread = computed(() => {
    const read = shown.value.result?.waiting
    return Boolean(read && read.sessions === null)
  })
  const ownDay = (entry: InputRequestEntry) =>
    !shown.value.entries.some(
      (shownEntry) => requestIdentity(shownEntry) === requestIdentity(entry),
    )

  function changed(entry: InputRequestEntry) {
    if (ownDay(entry)) day.changed(entry)
    else shown.value.changed(entry)
  }
  function remove(entry: InputRequestEntry) {
    const key = requestIdentity(entry)
    delete drafts.value[key]
    dismissed.value.add(key)
    shown.value.dismiss(entry)
  }
  const hasVisibleAnswer = () => shown.value.entries.some((entry) => seesAnswer(entry))
  function refresh() {
    if (shown.value.loading && hasVisibleAnswer()) shown.value.readAgain()
    else void shown.value.refresh()
    void day.refresh()
  }

  /**
   * The window opens on what waits: on the results to accept when there is nothing to answer.
   * From then on the tab is the reader's.
   */
  const chosen = ref(false)
  function choose(next: InboxTab) {
    chosen.value = true
    tab.value = next
  }
  function settleTab() {
    if (chosen.value || !shown.value.result) return
    chosen.value = true
    tab.value = !counts.value.answer && counts.value.accept ? 'accept' : 'answer'
  }
  watch(
    host.open,
    (open) => {
      if (!open) return
      chosen.value = false
      dismissed.value.clear()
      answeredOpen.value = false
      tab.value = 'answer'
      settleTab()
    },
    { immediate: true },
  )
  watch(() => shown.value.result, settleTab)

  // The dialog's forms can be gone while their drafts and the last list remain.
  // A reopened form cannot rely on that list to retry a refused or interrupted write.
  watch(
    [host.open, tab],
    ([open], [wasOpen]) => {
      if (!open) return
      if (!wasOpen && shown.value.entries.length) shown.value.readAgain()
      else if (!wasOpen || (inList.value && hasVisibleAnswer())) refresh()
    },
    { flush: 'post' },
  )

  const listed = () =>
    everywhere.sessions
      .map(({ session, reason, since }) => `${session} ${reason} ${since}`)
      .sort()
      .join('\n')
  const behind = () => host.asking() !== null && host.asking() !== listed()
  /** The stream moved on while a read was out: that read may be the older of the two. */
  const outdated = ref(false)
  watch(host.asking, () => {
    if (everywhere.loading) outdated.value = true
    else if (behind()) reread()
  })
  watch(
    () => everywhere.loading,
    (loading) => {
      if (loading || !outdated.value) return
      outdated.value = false
      if (behind()) reread()
    },
  )
  function reread() {
    void everywhere.refresh()
    if (host.scope()) void within.refresh()
  }

  return reactive({
    answered,
    answeredOpen,
    answeredRead: computed(() => {
      if (day.failed) return 'failed'
      if (!day.result) return 'unread'
      return day.partial || day.result?.has_more ? 'partial' : 'whole'
    }),
    changed,
    choose,
    count: computed(() => everywhere.count),
    counts,
    drafts,
    inList,
    inPlace,
    kindTab,
    list,
    pinnedRequest,
    refresh,
    remove,
    sequence,
    sessionsUnread,
    shown,
    steps,
    tab,
    waiting,
  })
}

export type Inbox = ReturnType<typeof useInbox>
