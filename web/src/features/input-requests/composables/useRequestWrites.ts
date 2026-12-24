import { computed, onUnmounted, ref, shallowReactive, shallowRef, watch } from 'vue'

import { announceRequestWrite } from '@/features/input-requests/composables/useInputRequests.ts'
import type { AnswerRead } from '@/features/input-requests/composables/useInputRequests.ts'
import { useRequestDeadline } from '@/features/input-requests/composables/useRequestDeadline.ts'
import {
  alreadySaid,
  ANSWER_VERSION_LIMIT,
  differsFromAnswer,
} from '@/features/input-requests/utils/answerChange.ts'
import {
  currentEnough,
  isCommentList,
  requestIdentity,
} from '@/features/input-requests/utils/requestIdentity.ts'
import {
  checkAnswers,
  EMPTY_DRAFT,
  noteTooLong,
} from '@/features/input-requests/utils/validateAnswers.ts'
import type { RequestDraft } from '@/features/input-requests/utils/validateAnswers.ts'

import {
  noteKey,
  notesFit,
  notesFor,
  sentNotes,
  withNotes,
} from '@/entities/work-item/utils/reviewNotes.ts'

import type { CancelList } from '@/shared/api/inputRequestAction.ts'
import {
  answerInputRequest,
  changeInputRequestAnswer,
  declineInputRequest,
  fetchInputRequest,
  InputRequestError,
  inputRequestRefusal,
} from '@/shared/api/inputRequestApi.ts'
import type { InputRequestEntry } from '@/shared/api/inputRequestModel.ts'
import { planningSpaceEntity } from '@/shared/api/platformPlanningRefs.ts'
import { grantFocus } from '@/shared/lib/focusRight.ts'
import type { FocusRight } from '@/shared/lib/focusRight.ts'
import { isStartWait } from '@/shared/lib/startWait.ts'
import { useLoadingPresence } from '@/shared/ui/loadingPresence.ts'

const SUPPORTED_FIELDS = new Set(['boolean', 'choice', 'multi_choice', 'text', 'verdict'])

// A write belongs to the question, even when its form closes and opens elsewhere.
// The open date picker alone cannot tell which of the two button groups sent it.
type PendingWrite = 'writing' | 'postponing'
const writing = shallowReactive(new Map<string, PendingWrite>())

export type AnswerProgress = PendingWrite | AnswerRead

type Action = 'answer' | 'change' | 'decline'
type Checked = ReturnType<typeof checkAnswers>
/**
 * How a press ended: it only asked (`asked`), could not start (`held`), stopped at a field
 * (`refused`), or wrote and went through (`sent`) or did not (`failed`).
 */
export type Outcome = 'asked' | 'failed' | 'held' | 'refused' | 'sent'

/** Why a write did not go through, by the message that says it. */
export type Failure = 'conflict' | 'mutationError' | 'taskClosed' | 'untilRefused'
function failure(error: unknown): Failure {
  if (!(error instanceof InputRequestError)) return 'mutationError'
  if (error.reason === 'item_closed') return 'taskClosed'
  if (error.reason === 'deferral') return 'untilRefused'
  return error.status === 409 || error.status === 410 ? 'conflict' : 'mutationError'
}

// The sending form is gone. Readers must check the result, even if the reply was lost.
function reportDetachedWrite(): Outcome {
  announceRequestWrite()
  return 'held'
}

/**
 * One question's own copy of how it stands, and the writes that change it.
 *
 * The copy goes forward only: a read that began before an answer confirmed here says
 * the question still waits, and it must not bring the fields back. A write's answer
 * that names another question is not an answer to this one. A write that failed leaves
 * the question as it was, because what is on the server is not known until it is read.
 *
 * Declining is the one write a person need put nothing into, and it cannot be taken back,
 * so asking for it the first time only asks in return (`declining`), and nothing else can
 * start it.
 *
 * An answered question can be changed while its task is open. The change is written against
 * the revision its form was opened on, not the copy here, which a poll may have moved on: an
 * answer that changed under the form is a conflict to read, not something to overwrite. A
 * write that went wrong stays on screen across those polls, for the same reason.
 *
 * What the form holds is the host's, written back through `write`: an answer or a change that
 * confirmed took it, so it empties; a decline leaves it, as what was not sent; and a read while
 * a change is open moves the revision the change is written against to what the read said.
 *
 * Whether the form can send is one rule (`sendDisabled`), the same one a write is held to, so
 * the way on and the write cannot disagree on it.
 *
 * A write and a read the person asked for are given the right to move focus as they begin
 * (`grantFocus`), and the host's answers to how they ended move focus through it: a person who
 * went on into another field while the answer was out is left there. A write the person started
 * elsewhere, for several questions at once, comes with its own right and its own draft: what
 * one press of a kind's answer sends, or what accepting a recommendation filled (`sendSeen`).
 */
export function useRequestWrites(host: {
  answerRead: () => AnswerRead | undefined
  draft: () => RequestDraft
  entry: () => InputRequestEntry
  /** The reason now stands where it is read, focus going to it under `right`. */
  failed: (right: FocusRight) => Promise<void>
  /** The question's task is closed, so its answer stays as it is. */
  itemClosed: () => boolean
  /** The send stopped at this field. */
  refuse: (field: string) => Promise<void>
  /**
   * A write confirmed, or a read asked for: `reread` is a read while a change is open. Focus
   * goes on under `right`.
   */
  settled: (result: InputRequestEntry, reread: boolean, right: FocusRight) => Promise<void> | void
  /** A pending editor insertion can still change the outgoing answer. */
  uploading?: () => boolean
  /** What the form holds is replaced. */
  write: (draft: RequestDraft) => void
}) {
  const local = ref(host.entry())
  const busyHere = ref(false)
  const sending = computed(() => writing.get(requestIdentity(local.value)))
  const busy = computed(() => busyHere.value || Boolean(sending.value))
  // A read can hold Send while leaving the draft editable. A write holds the
  // fields too, even on a form reopened before that write returned.
  const checking = useLoadingPresence(
    () => !sending.value && (busyHere.value || host.answerRead() === 'checking'),
  )
  const answerBlocked = computed(() => checking.held.value || Boolean(host.answerRead()))
  const busyMark = computed(() => busy.value || checking.held.value || undefined)
  const progress = computed<AnswerProgress | undefined>(() => {
    if (sending.value) return sending.value
    if (checking.shown.value) return 'checking'
    return host.answerRead() === 'failed' ? 'failed' : undefined
  })
  const error = ref<'' | Failure>('')
  /**
   * What the last answer would cancel that nobody confirmed, as the server's refusal listed it:
   * a list to confirm, not a failure, so nothing waits on a read and the question stays open.
   */
  const listed = shallowRef<CancelList | null>(null)
  /** The fields the last send refused, by id; each clears once it is edited. */
  const refused = ref<string[]>([])
  const requiresRefresh = ref(false)
  /** Declining was asked for once, and the next word on it decides. */
  const asked = ref(false)
  /**
   * The last write here was recorded and carried nothing out, as its answer's `warnings` said.
   * Only that answer says it, so it stands until another write or another question, not until
   * the next read of the list, which says nothing of it.
   */
  const answerWarning = ref<{ details: string[]; version: number } | null>(null)
  const warnings = computed(() =>
    answerWarning.value?.version === local.value.request.answer_version
      ? answerWarning.value.details
      : [],
  )
  const warned = computed(() => warnings.value.length > 0)
  /** What the server answered to the write that did not go through, where it said anything. */
  const serviceAnswer = ref<string | null>(null)
  let generation = 0
  const request = computed(() => local.value.request)
  const pastDue = useRequestDeadline(request)
  onUnmounted(() => {
    generation++
  })
  function forget() {
    serviceAnswer.value = null
    error.value = ''
    listed.value = null
    refused.value = []
    requiresRefresh.value = false
    asked.value = false
  }
  /** The question moved on under an open change, which no write's answer says. */
  function overtaken() {
    error.value = 'conflict'
    serviceAnswer.value = null
    requiresRefresh.value = true
  }
  watch(host.entry, (entry) => {
    if (requestIdentity(entry) !== requestIdentity(local.value)) {
      generation++
      busyHere.value = false
      answerWarning.value = null
      forget()
    } else if (!currentEnough(local.value, entry)) return
    else if (
      changing.value &&
      entry.request.answer_version > request.value.answer_version &&
      !alreadySaid(entry.request, host.draft())
    ) {
      overtaken()
    }
    if (entry.request.status !== 'pending' && !changing.value) forget()
    local.value = entry
  })
  // A poll or Check status may be the first receipt for a lost response. Preserve
  // later edits and even words in fields the submitted choices had hidden.
  watch(request, (next) => {
    if (alreadySaid(next, host.draft())) host.write(EMPTY_DRAFT)
  })
  const supported = computed(() =>
    request.value.fields.every((field) => SUPPORTED_FIELDS.has(field.type)),
  )
  const writable = computed(
    () =>
      host.entry().target.writable &&
      local.value.target.writable &&
      request.value.status === 'pending' &&
      !pastDue.value &&
      supported.value,
  )
  const changing = computed(
    () => request.value.status === 'answered' && host.draft().changing !== null,
  )
  // The draft can outlive the card. A newer revision already present on remount is a conflict too.
  watch(
    () => changing.value && host.draft().changing !== request.value.revision,
    (moved) => {
      if (!moved || busyHere.value) return
      // One's own change, sent from a form that was gone before the answer came, is no conflict.
      if (alreadySaid(request.value, host.draft())) host.write(EMPTY_DRAFT)
      else {
        overtaken()
      }
    },
    { immediate: true },
  )
  /**
   * Its purpose, action or options carry writes, which the owner's answer carries out once, or its
   * answer started the work under a goal: the server refuses to decline it or to change the answer,
   * so neither is offered.
   */
  const carriesActions = computed(
    () =>
      Boolean(request.value.purpose || request.value.action) ||
      isStartWait(request.value) ||
      request.value.fields.some((field) => field.options.some((option) => option.actions)),
  )
  const declinable = computed(() => !carriesActions.value)
  /** Whether this answer can be changed from here, as far as the card can tell. */
  const changeable = computed(
    () =>
      !carriesActions.value &&
      host.entry().target.writable &&
      local.value.target.writable &&
      request.value.status === 'answered' &&
      supported.value &&
      !host.itemClosed() &&
      request.value.answer_version < ANSWER_VERSION_LIMIT,
  )
  /** Nothing to save while the form says what the answer already says. */
  const unchanged = computed(
    () => changing.value && !host.uploading?.() && !differsFromAnswer(request.value, host.draft()),
  )
  const declining = computed(() => asked.value && writable.value && !requiresRefresh.value)
  /** Whether a write of this kind can go: none waits on a read, and the form has something to say. */
  function opens(action: Action) {
    if (requiresRefresh.value || host.uploading?.() || answerBlocked.value) return false
    if (action === 'decline' && !declinable.value) return false
    return action === 'change' ? changeable.value && !unchanged.value : writable.value
  }
  /** The way on can send nothing from what the form holds now. */
  const sendDisabled = computed(() => !opens(changing.value ? 'change' : 'answer'))
  /** The fields take nothing: a write is out, or nothing here can be written. */
  const fieldsDisabled = computed(() => busy.value || !(changing.value || writable.value))
  /**
   * Only a write the server refused or could not confirm, or a deadline that has passed
   * here, needs the request read again; a question that has closed has nothing left to read
   * unless its answer is being changed.
   */
  const canRefresh = computed(() =>
    request.value.status === 'pending'
      ? error.value !== '' || pastDue.value
      : changing.value && error.value !== '',
  )

  async function fail(
    code: Failure,
    blocking: boolean,
    right: FocusRight,
    answer: string | null = null,
  ) {
    error.value = code
    serviceAnswer.value = answer
    if (blocking) requiresRefresh.value = true
    await host.failed(right)
  }
  /** Takes back the first step of declining, unless the write is already out. */
  function stepBack() {
    if (!busy.value) asked.value = false
  }
  async function resolve(
    action: Action,
    given: { draft?: RequestDraft; right?: FocusRight } = {},
  ): Promise<Outcome> {
    if (busy.value || !opens(action)) return 'held'
    // A person need put nothing into a question to decline it, and it cannot be taken back,
    // so whatever brought this press here, the first one only asks.
    if (action === 'decline' && !asked.value) {
      asked.value = true
      return 'asked'
    }
    const draft = given.draft ?? host.draft()
    // The comment's own field stands open over any words in it, and says why they cannot go.
    if (action !== 'decline' && noteTooLong(draft)) return 'held'
    const checked =
      action === 'decline'
        ? null
        : checkAnswers(request.value.fields, draft, { list: isCommentList(local.value) })
    refused.value = checked?.refused ?? []
    const first = refused.value[0]
    if (first !== undefined) {
      // Taken to the first field to fix, the reader hears its message with it.
      await host.refuse(first)
      return 'refused'
    }
    asked.value = action === 'decline'
    return write(action, checked, draft, given.right ?? grantFocus())
  }
  function send(action: Action, checked: Checked | null, draft: RequestDraft) {
    const entry = local.value
    if (!checked || action === 'decline') return declineInputRequest(entry)
    const { note, changing: base } = draft
    const parts = { own: checked.own, field_notes: checked.fieldNotes }
    if (action === 'answer') {
      const key = noteKey(
        planningSpaceEntity(entry.target.space_ref).resource_id,
        entry.request.work_item_id,
      )
      const rows =
        entry.request.purpose === 'review' && checked.values.answer === 'return'
          ? notesFor(key)
          : []
      if (!rows.length) return answerInputRequest(entry, checked.values, note, parts)
      const body = withNotes(note, rows)
      if (!notesFit(note, rows)) throw new RangeError('Review notes exceed the answer limit')
      return answerInputRequest(entry, checked.values, body, parts).then((result) => {
        if (
          requestIdentity(result) === requestIdentity(entry) &&
          result.request.status === 'answered' &&
          result.request.note === body
        )
          sentNotes(key, rows)
        return result
      })
    }
    const atBase = {
      ...entry,
      request: { ...entry.request, revision: base ?? entry.request.revision },
    }
    return changeInputRequestAnswer(atBase, checked.values, { ...parts, note })
  }
  async function settle(result: InputRequestEntry, action: Action | null, right: FocusRight) {
    const draft = host.draft()
    const reread = action === null && draft.changing !== null
    if (action === 'answer' || action === 'change') host.write(EMPTY_DRAFT)
    // A read while the form is open: from here on the change is written against what it said.
    if (reread) host.write({ ...draft, changing: result.request.revision })
    await host.settled(result, reread, right)
  }
  async function write(
    action: Action,
    checked: Checked | null,
    draft: RequestDraft,
    right: FocusRight,
  ): Promise<Outcome> {
    const identity = requestIdentity(local.value)
    const current = ++generation
    busyHere.value = true
    writing.set(
      identity,
      action === 'answer' && checked?.values.answer === 'later' ? 'postponing' : 'writing',
    )
    serviceAnswer.value = null
    error.value = ''
    listed.value = null
    answerWarning.value = null
    try {
      const result = await send(action, checked, draft)
      if (current !== generation || identity !== requestIdentity(local.value))
        return reportDetachedWrite()
      if (requestIdentity(result) !== identity || !currentEnough(local.value, result)) {
        await fail('mutationError', true, right)
        return 'failed'
      }
      local.value = result
      answerWarning.value = {
        version: result.request.answer_version,
        details: result.request.warnings ?? [],
      }
      await settle(result, action, right)
      return 'sent'
    } catch (error_) {
      if (current !== generation) return reportDetachedWrite()
      if (error_ instanceof InputRequestError && error_.cancelList) {
        listed.value = error_.cancelList
        await host.failed(right)
      } else {
        // A day or card the server does not take leaves the question open for another answer.
        const code = failure(error_)
        await fail(code, code !== 'untilRefused', right, inputRequestRefusal(error_))
      }
      return 'failed'
    } finally {
      writing.delete(identity)
      if (current === generation) {
        busyHere.value = false
        asked.value = false
      }
    }
  }
  async function refresh(right = grantFocus()) {
    if (busy.value) return
    const entry = local.value
    const identity = requestIdentity(entry)
    const current = ++generation
    busyHere.value = true
    try {
      const result = await fetchInputRequest(entry.target, entry.request.request_id)
      if (current !== generation || identity !== requestIdentity(local.value)) return
      if (requestIdentity(result) !== identity) {
        await fail('mutationError', false, right)
        return
      }
      // A poll may have confirmed an answer while Check status was still in flight.
      if (!currentEnough(local.value, result)) return
      local.value = result
      error.value = ''
      requiresRefresh.value = false
      await settle(result, null, right)
    } catch {
      if (current === generation) await fail('mutationError', false, right)
    } finally {
      if (current === generation) busyHere.value = false
    }
  }
  /**
   * Writes what a list of several questions filled, for the question as that list showed it, at
   * its revision. After a write that could not be confirmed the question is read first: the same
   * answer already recorded counts as sent, and is not written again.
   */
  async function sendSeen(draft: RequestDraft, right: FocusRight, seen: number): Promise<Outcome> {
    if (busy.value) return 'held'
    if (requiresRefresh.value) {
      await refresh(right)
      if (requiresRefresh.value) return 'failed'
      if (request.value.status === 'answered' && alreadySaid(request.value, draft)) return 'sent'
    }
    return request.value.revision === seen ? resolve('answer', { draft, right }) : 'held'
  }
  return {
    answerBlocked,
    busy,
    busyMark,
    canRefresh,
    changeable,
    changing,
    declinable,
    declining,
    error,
    fieldsDisabled,
    forget,
    listed,
    local,
    pastDue,
    progress,
    refresh,
    refused,
    request,
    requiresRefresh,
    resolve,
    sendDisabled,
    sendSeen,
    serviceAnswer,
    stepBack,
    supported,
    unchanged,
    warned,
    warnings,
    writable,
  }
}
