import { computed, inject, provide, reactive, ref, shallowRef, watch } from 'vue'
import type { ComputedRef, InjectionKey } from 'vue'

import { useDecidedAnswers } from '@/features/input-requests/composables/useDecidedAnswers.ts'
import { useInboxDrafts } from '@/features/input-requests/composables/useInboxDrafts.ts'
import { useInputRequests } from '@/features/input-requests/composables/useInputRequests.ts'
import type { RequestSource } from '@/features/input-requests/composables/useInputRequests.ts'
import { useStartHolds } from '@/features/input-requests/composables/useStartHolds.ts'
import { holdsDraft } from '@/features/input-requests/utils/answerChange.ts'
import { waitingTab } from '@/features/input-requests/utils/inboxTabs.ts'
import type { InboxTab, WaitingTab } from '@/features/input-requests/utils/inboxTabs.ts'
import { requestIdentity } from '@/features/input-requests/utils/requestIdentity.ts'
import {
  questionAddress,
  readQuestionAddress,
} from '@/features/input-requests/utils/requestsAddress.ts'
import type { RequestsPlace } from '@/features/input-requests/utils/requestsAddress.ts'
import { hasDraft } from '@/features/input-requests/utils/validateAnswers.ts'

import { fetchInputRequest, isGone } from '@/shared/api/inputRequestApi.ts'
import type { QuestionScope } from '@/shared/api/inputRequestApi.ts'
import type { InputRequestEntry } from '@/shared/api/inputRequestModel.ts'
import type { ChoiceOption } from '@/shared/ui/choiceControls.ts'
import type { MenuEntry } from '@/shared/ui/menuEntries.ts'

/** What the section asks of the list on show (`RequestList`), which is not there before its code. */
export interface ShownList {
  kindOptions: readonly ChoiceOption[]
  menuEntries: readonly MenuEntry[]
  /** The place of the question on show on the way through those that wait (`RequestNavigator`). */
  way: { at: number; left: number | null; total: number }
  expectRefresh: () => void
  /** Shows the question at that place of the way. */
  go: (place: number) => void
  holdsFocus: (entry: InputRequestEntry) => boolean
  holdsReader: (entry: InputRequestEntry) => boolean
  seesAnswer: (entry: InputRequestEntry) => boolean
  /** Takes the keyboard to where the question on show is answered. */
  toAnswer: () => void
}

/**
 * What «Needs my answer» holds, apart from the section that draws it (`RequestInbox`): the reads,
 * the drafts and the question on show. It lives as long as the shell does, so closing the
 * section's tab costs no typed word, and the rail's count goes on while nothing of it is drawn.
 *
 * Where the reader is, the tab and the question, is the host's to keep (`place`, `move`), which
 * the shell does in the address. A question the address names and no list brings, answered since
 * or out of the narrowing, is read on its own (`seeking` says how that goes).
 *
 * Beside the questions it holds the goals that wait for the owner's word to start (`starts`),
 * which no count of what waits holds. Their tab stands while one waits (`startStands`), and for a
 * reader in it until they leave, though the last was started meanwhile.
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
  /** The section stands in a tab, on the screen or not. */
  kept?: () => boolean
  move: (place: RequestsPlace, mode: 'push' | 'replace') => void
  /** Shows one scope's questions, or every space's again. */
  narrow: (scope: QuestionScope | null) => void
  /** The section is on the screen. */
  open: () => boolean
  place: () => RequestsPlace
  /** This window has somewhere to say what waits: a document in a window of its own has not. */
  read: () => boolean
  scope: () => QuestionScope | null
}) {
  const kept = host.kept ?? host.open
  /** The list on show; until its code is resident it holds nothing a reader is in. */
  const list = shallowRef<Partial<ShownList> | null>(null)
  const kindTab = ref('all')
  const isChosen = (entry: InputRequestEntry) => host.place().question === questionAddress(entry)

  /** Something is typed or chosen in the question, or the form of a change stands open in it. */
  function written(entry: InputRequestEntry) {
    const draft = drafts.value[requestIdentity(entry)]
    return Boolean(draft && (draft.changing !== null || hasDraft(draft)))
  }
  /** A question answered elsewhere stays while it is on show or holds something typed or chosen. */
  const holding = (entry: InputRequestEntry) =>
    isChosen(entry) ||
    holdsDraft(entry.request, drafts.value[requestIdentity(entry)]) ||
    (list.value?.holdsFocus?.(entry) ?? false)
  /**
   * A question that stopped waiting is put aside under «Answered» at the first read after which
   * it is not the one on show, holds nothing typed or chosen, no form of a change stands open in
   * it, and neither the pointer nor the keyboard is on its row or after it in the list, which it
   * would move from under them.
   */
  function settles(entry: InputRequestEntry) {
    return !written(entry) && !isChosen(entry) && !(list.value?.holdsReader?.(entry) ?? false)
  }
  const inList = computed(() => tab.value === 'answer' || tab.value === 'accept')
  const seesAnswer = (entry: InputRequestEntry) =>
    host.open() &&
    inList.value &&
    document.visibilityState !== 'hidden' &&
    Boolean(list.value?.seesAnswer?.(entry))
  const everywhere = reactive(
    useInputRequests(
      () => (host.read() ? 'all' : null),
      holding,
      settles,
      (entry) => !host.scope() && seesAnswer(entry),
    ),
  )
  const within = reactive(useInputRequests(() => host.scope(), holding, settles, seesAnswer))
  /** The reader the list shows: the space's while the section is narrowed to one. */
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
  const starts = useStartHolds(() => shown.value.result?.start_holds ?? [])
  /** How many wait in each of the two tabs, the sessions among what to answer. */
  const counts = computed(() => ({
    ...questions.value,
    answer: questions.value.answer + shown.value.sessions.length,
  }))
  /** The sessions waiting could not be read, though the questions were. */
  const sessionsUnread = computed(() => {
    const read = shown.value.result?.waiting
    return Boolean(read && read.sessions === null)
  })
  const ownDay = (entry: InputRequestEntry) =>
    !shown.value.entries.some(
      (shownEntry) => requestIdentity(shownEntry) === requestIdentity(entry),
    )

  const all = computed(() => [...inPlace.value, ...answered.value])
  const chosen = computed(() => all.value.find((entry) => isChosen(entry)))
  const { drafts, dirty, drop, lost } = useInboxDrafts({
    bring: hold,
    // A draft of another space's question is that space's, whatever the list is narrowed to.
    known: () => [...all.value, ...everywhere.entries],
    read: () => (everywhere.result ? [shown.value.result, everywhere.result] : null),
  })

  /**
   * The section opens on what waits: on the results to accept when there is nothing to answer.
   * From then on the tab is the reader's.
   */
  const opening = ref<WaitingTab | null>(null)
  const tab: ComputedRef<InboxTab> = computed(() =>
    chosen.value ? waitingTab(chosen.value) : (host.place().tab ?? opening.value ?? 'answer'),
  )
  watch(
    () => shown.value.result,
    (result) => {
      if (result)
        opening.value ??= !counts.value.answer && counts.value.accept ? 'accept' : 'answer'
    },
    { immediate: true },
  )
  const decided = useDecidedAnswers({
    open: () => host.open() && tab.value === 'decided',
    scope: host.scope,
  })
  const inStart = computed(() => host.open() && tab.value === 'start')
  /** The reader saw something wait in the tab and is there still. */
  const startLingers = ref(false)
  watch(
    [inStart, () => starts.rows.value.length > 0],
    ([there, waits]) => {
      if (there && waits) startLingers.value = true
      if (there) return
      startLingers.value = false
      starts.leave()
    },
    { immediate: true },
  )
  const startStands = computed(() => starts.rows.value.length > 0 || startLingers.value)
  // An address of the tab, or a way back to the section left in it, when nothing waits there.
  watch(
    () => inStart.value && shown.value.result !== null && !startStands.value,
    (empty) => {
      if (empty) host.move({ question: null, tab: opening.value ?? 'answer' }, 'replace')
    },
    { immediate: true },
  )
  const sameQuestion = (one: InputRequestEntry, other: InputRequestEntry) =>
    requestIdentity(one) === requestIdentity(other)
  /** The question last on show in each tab, which the tab comes back to while it stands there. */
  const last: Partial<Record<InboxTab, InputRequestEntry>> = {}
  watch(chosen, (entry) => {
    if (entry) last[waitingTab(entry)] = entry
  })
  function show(entry: InputRequestEntry | null, mode: 'push' | 'replace' = 'push') {
    host.move(
      {
        question: entry && questionAddress(entry),
        tab: entry ? waitingTab(entry) : tab.value,
      },
      mode,
    )
  }
  /** Shows a tab, with the question it was left at unless the list stands alone (`bare`). */
  function choose(next: InboxTab, bare = false) {
    if (next === tab.value) return
    const left = bare ? undefined : last[next]
    const stands = left && inPlace.value.some((entry) => sameQuestion(entry, left))
    const back = stands ? questionAddress(left) : null
    host.move({ question: back, tab: next }, 'push')
  }

  /** How the read of a question no list brought goes; null while there is nothing to seek. */
  const seeking = ref<'failed' | 'missing' | 'reading' | null>(null)
  let sought: AbortController | undefined
  /** The question just taken off the list, until the address leaves it. */
  let removed = ''
  function hold(entry: InputRequestEntry) {
    shown.value.bring(entry, !written(entry))
  }
  async function seek() {
    sought?.abort()
    seeking.value = null
    const { question, tab: beside } = host.place()
    const read = shown.value.result || shown.value.failed
    const named = question === null ? null : readQuestionAddress(question)
    if (!named || !read || !host.open() || chosen.value || question === removed) return
    const { signal } = (sought = new AbortController())
    seeking.value = 'reading'
    try {
      const entry = await fetchInputRequest(named.target, named.id, signal)
      if (signal.aborted) return
      hold(entry)
      const address = questionAddress(entry)
      seeking.value = null
      // Its task was merged into another since the address was written.
      if (address !== question) host.move({ question: address, tab: beside }, 'replace')
    } catch (error) {
      if (signal.aborted) return
      seeking.value = isGone(error) ? 'missing' : 'failed'
    }
  }
  watch(
    [
      () => host.place().question,
      () => Boolean(shown.value.result || shown.value.failed),
      () => Boolean(chosen.value),
      host.open,
      host.scope,
    ],
    ([question]) => {
      if (question !== removed) removed = ''
      void seek()
    },
    { immediate: true },
  )

  function changed(entry: InputRequestEntry) {
    if (ownDay(entry)) day.changed(entry)
    else shown.value.changed(entry)
  }
  function remove(entry: InputRequestEntry) {
    const key = requestIdentity(entry)
    if (isChosen(entry)) removed = questionAddress(entry)
    delete drafts.value[key]
    dismissed.value.add(key)
    shown.value.dismiss(entry)
  }
  const hasVisibleAnswer = () => shown.value.entries.some((entry) => seesAnswer(entry))
  function refresh() {
    if (shown.value.loading && hasVisibleAnswer()) shown.value.readAgain()
    else void shown.value.refresh()
    void day.refresh()
    if (seeking.value !== 'reading') void seek()
  }

  // A closed tab takes its forms along while their drafts and the last list remain. A reopened
  // form cannot rely on that list to retry a refused or interrupted write.
  let anew = true
  watch(kept, (stands) => {
    if (stands) return
    anew = true
    opening.value = null
    answeredOpen.value = false
    dismissed.value.clear()
    for (const key of ['answer', 'accept'] as const) delete last[key]
  })
  watch(
    [host.open, tab],
    ([open], [wasOpen]) => {
      if (!open) return
      if (anew && shown.value.entries.length) shown.value.readAgain()
      else if (!wasOpen || (inList.value && hasVisibleAnswer())) refresh()
      anew = false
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
    active: computed(() => host.open()),
    answered,
    answeredOpen,
    answeredRead: computed(() => {
      if (day.failed) return 'failed'
      if (!day.result) return 'unread'
      return day.partial || day.result?.has_more ? 'partial' : 'whole'
    }),
    changed,
    choose,
    chosen,
    count: computed(() => everywhere.count),
    counts,
    decided: reactive(decided),
    dirty,
    drafts,
    drop,
    inList,
    inPlace,
    kindTab,
    list,
    lost,
    named: computed(() => host.place().question !== null),
    narrow: (scope: QuestionScope | null) => host.narrow(scope),
    refresh,
    remove,
    scope: computed(() => host.scope()),
    seeking,
    sessionsUnread,
    show,
    shown,
    starts: reactive(starts),
    startStands,
    tab,
    /** Every space's questions and sessions, whatever the section is narrowed to. */
    total: computed(() => everywhere),
    waiting,
  })
}

export type Inbox = ReturnType<typeof useInbox>

const INBOX: InjectionKey<Inbox> = Symbol('requests-inbox')

/** The shell keeps the one inbox, for the rail's count and for the section wherever it stands. */
export const provideInbox = (inbox: Inbox) => provide(INBOX, inbox)
export function useSharedInbox() {
  const inbox = inject(INBOX, null)
  if (!inbox) throw new Error('The shell provides no inbox')
  return inbox
}
