import { computed, inject, nextTick, provide, ref, shallowRef, watch } from 'vue'
import type { InjectionKey } from 'vue'

import { useTabDraft } from '@/widgets/work-item-inspector/utils/tabDraft.ts'
import { useDraftSource } from '@/widgets/work-item-inspector/utils/useDraftGuard.ts'
import { useInspectorMutation } from '@/widgets/work-item-inspector/utils/useInspectorMutation.ts'

import { useThreadWrites } from '@/features/discussion-thread/composables/useThreadWrites.ts'
import type { ThreadParent } from '@/features/discussion-thread/composables/useThreadWrites.ts'

import type { WorkItem } from '@/shared/api/planningModel.ts'
import { grantFocus } from '@/shared/lib/focusRight.ts'
import type { FocusRight } from '@/shared/lib/focusRight.ts'
import { chosenTasks } from '@/shared/lib/mentionSuggest.ts'
import { moveFocus } from '@/shared/lib/moveFocus.ts'
import { placeFocus } from '@/shared/lib/scriptedFocus.ts'
import type { EditorSuggestion } from '@/shared/ui/MarkdownEditor.vue'

export type ThreadForm = 'reply' | 'steps'

type ReplyHandle = { uploading: boolean; takeFocus: () => void }
type ThreadForms = ReturnType<typeof useThreadForms>

const THREAD_FORMS: InjectionKey<ThreadForms> = Symbol('thread-forms')

/** The ids a thread's controls answer to, for focus to come back to them. */
export const replyAnchor = (key: string) => `thread-reply-${key}`
export const entryAnchor = (rootId: number) => `work-report-${rootId}`
export const writtenAnchor = (commentId: number) => `thread-comment-${commentId}`

const anchored = (id: string) => document.querySelector<HTMLElement>(`#${id}`)

/**
 * The whole that stands for a thread and outlasts its forms, a comment's `article` or a
 * question's card, marked with the thread's key in `data-thread`.
 */
const threadWhole = (key: string) => document.querySelector<HTMLElement>(`[data-thread="${key}"]`)

/**
 * The forms of a card's threads: one stands open at a time and every thread keeps what was
 * written in its own, so opening another form sets a draft aside rather than losing it.
 * Those drafts are text nobody has anywhere else, so the card asks before leaving them.
 *
 * Focus follows a write. A write waits until the card is read again, with the thread's controls
 * disabled. A form the write closes as it answers takes what held focus with it, and what
 * opened the form waits disabled, so the thread holds the focus until the read is in
 * (`threadWhole`); then it goes back to what opened the form, and on to a new reply, which
 * exists only after that read, once it stands. Each move asks the right its action was given as it began
 * (`grantFocus`): a person who has gone on into another field while the write was out stays
 * there, and loses neither the field nor the letters they type into it.
 *
 * A thread has as many ways into its reply as it has entries and only one form. So a form
 * left comes back to the icon that opened it, and an icon pressed while its thread's form
 * stands open takes focus to that form instead of leaving it on the icon.
 *
 * Making steps of a list is a form of the thread too, under the entry whose list it is,
 * root or reply; once the steps are written it gives way to a line saying how many.
 *
 * A reply tells the tasks chosen from its `@` list as a comment does. What was chosen is
 * kept with the draft so it survives a change of editor.
 */
export function useThreadForms(identity: () => string, reread: () => Promise<unknown>) {
  const { pending, error, submit } = useInspectorMutation(identity, reread)
  const writes = useThreadWrites(identity, submit)
  const open = ref<{ form: ThreadForm; key: string } | null>(null)
  const saved = useTabDraft(identity, 'reply')
  const { replyIntent } = writes
  function readReplies() {
    const fields = saved.read()
    replyIntent.clear()
    for (const key of Object.keys(fields)) {
      if (!key.startsWith('intent:')) continue
      const thread = key.slice('intent:'.length)
      if (Object.hasOwn(fields, thread) && fields[thread].trim())
        replyIntent.restore(thread, fields[key])
      delete fields[key]
    }
    return fields
  }
  const replies = ref(readReplies())
  const chosen = new Map<string, ReturnType<typeof chosenTasks>>()
  /** The entry whose list the open steps form is for, and the one the last steps went from. */
  const stepsOf = ref<number | null>(null)
  const added = ref<{ count: number; entry: number } | null>(null)
  /** The thread the last failed write belongs to, and which of its controls made it. */
  const failedAt = ref<{ form: ThreadForm; key: string } | null>(null)
  // Only one reply editor is open. Replacing it would cancel its upload and lose the picture.
  const composer = shallowRef<ReplyHandle | null>(null)
  const uploading = computed(() => composer.value?.uploading === true)
  const busy = computed(() => pending.value || uploading.value)
  useDraftSource('reply', () => uploading.value)
  let owedReply: { id: number; right: FocusRight } | null = null
  let opener: HTMLElement | null = null

  // A pending ID is for a check only. Never restore an addressee.
  function saveReplies() {
    const fields = Object.fromEntries(
      Object.entries(replies.value).filter(([, text]) => text.trim()),
    )
    for (const key of Object.keys(fields)) {
      const token = replyIntent.token(key)
      if (token) fields[`intent:${key}`] = token
    }
    return saved.write(fields)
  }
  function editReply(key: string) {
    replyIntent.edit(key)
    failedAt.value = null
  }
  function setReply(key: string, text: string) {
    replies.value[key] = text
    if (text.trim()) return
    replyIntent.edit(key)
    const stored = saved.read()
    if (Object.hasOwn(stored, key)) {
      delete stored[key]
      delete stored[`intent:${key}`]
      saved.write(stored)
    }
  }
  useDraftSource('reply', () => Object.values(replies.value).some((text) => text.trim()), {
    save: saveReplies,
    forget: saved.forget,
  })

  // A draft emptied forgets what was chosen in it, as a comment's does.
  watch(
    replies,
    (drafts) => {
      for (const key of chosen.keys()) if (!drafts[key]?.trim()) chosen.delete(key)
    },
    { deep: true },
  )

  watch([identity, saved.key], () => {
    open.value = null
    replies.value = readReplies()
    chosen.clear()
    stepsOf.value = null
    added.value = null
    failedAt.value = null
    owedReply = null
    opener = null
  })

  const errorAt = (key: string, form: ThreadForm) =>
    failedAt.value?.key === key && failedAt.value.form === form ? error.value : ''
  const hasDraft = (key: string) => Boolean(replies.value[key]?.trim())
  const isOpen = (key: string, form?: ThreadForm) =>
    open.value?.key === key && (form === undefined || open.value.form === form)

  const stepsOpen = (key: string, entry: number) => isOpen(key, 'steps') && stepsOf.value === entry

  /** `entry` is the comment whose list a steps form takes its points from. */
  function show(key: string, form: ThreadForm, press?: Event, entry: number | null = null) {
    if (uploading.value) return
    failedAt.value = null
    added.value = null
    opener = press?.currentTarget instanceof HTMLElement ? press.currentTarget : null
    if (open.value?.key === key && open.value.form === form && stepsOf.value === entry)
      composer.value?.takeFocus()
    else open.value = { form, key }
    stepsOf.value = entry
  }
  /** The open form goes, saying which thread's it was. */
  function close() {
    const key = open.value?.key
    open.value = null
    failedAt.value = null
    return key
  }
  /** Focus goes back to what opened the thread's form, or to the thread's way into it. */
  async function backTo(key: string | undefined, right: FocusRight) {
    if (!key) return
    await nextTick()
    const first = anchored(replyAnchor(key))
    const to = opener?.isConnected ? opener : first
    opener = null
    right.take(() => placeFocus(to))
  }
  /**
   * A write went through and closed the thread's form, before the card is read again: the
   * thread holds the focus meanwhile, taken before the form goes.
   */
  function closeForRead(right: FocusRight) {
    const key = close()
    if (key) right.take(() => moveFocus(threadWhole(key)))
    return key
  }
  /** Escape, or Cancel: the words go with it, since asking first is the form's. */
  function cancel() {
    const current = open.value
    if (!current) return
    if (current.form === 'reply') setReply(current.key, '')
    void backTo(close(), grantFocus())
  }

  /** Focus on a reply that has just arrived, when one is owed. */
  function settleFocus() {
    if (owedReply === null) return
    const target = anchored(writtenAnchor(owedReply.id))
    if (!target) return
    const { right } = owedReply
    owedReply = null
    right.take(() => moveFocus(target))
  }

  /** A task chosen from the `@` list of one thread's reply. */
  function chose(key: string, row: EditorSuggestion) {
    const tasks = chosen.get(key) ?? chosenTasks()
    tasks.chose(row)
    chosen.set(key, tasks)
  }

  function sendReply(key: string, parent: ThreadParent) {
    failedAt.value = { form: 'reply', key }
    const right = grantFocus()
    const body = replies.value[key] ?? ''
    const words = { body, ...parent, ...chosen.get(key)?.told(body) }
    let written = 0
    let closed: string | undefined
    void writes
      .reply(key, words, (id) => {
        written = id
        setReply(key, '')
        closed = closeForRead(right)
      })
      .then(async (through) => {
        if (!through) return
        await backTo(closed, right)
        owedReply = { id: written, right }
        settleFocus()
      })
  }
  function sendSteps(
    key: string,
    entry: number,
    card: Pick<WorkItem, 'checklist' | 'revision'>,
    points: string[],
  ) {
    failedAt.value = { form: 'steps', key }
    const right = grantFocus()
    let closed: string | undefined
    void writes
      .addSteps(card, points, () => {
        closed = closeForRead(right)
        added.value = { count: points.length, entry }
      })
      .then((through) => {
        if (through) void backTo(closed, right)
      })
  }

  return {
    added,
    cancel,
    chose,
    editReply,
    errorAt,
    hasDraft,
    isOpen,
    pending,
    busy,
    composer,
    replies,
    replyIntent,
    sendReply,
    sendSteps,
    setReply,
    settleFocus,
    show,
    stepsOpen,
  }
}

/** The card's forms, for the threads under `InspectorThread`, which owns them. */
export function provideThreadForms(forms: ThreadForms) {
  provide(THREAD_FORMS, forms)
}

export function injectThreadForms() {
  const forms = inject(THREAD_FORMS)
  if (!forms) throw new Error('A thread stands inside InspectorThread')
  return forms
}
