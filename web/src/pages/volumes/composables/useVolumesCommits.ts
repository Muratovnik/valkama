/**
 * A period belongs to the page's numbers. It may temporarily leave the page without
 * a payload, but it does not change the commits' scope or cancel a write. Keep the
 * list, selection and reply with the page for the lifetime of that scope.
 */
import { computed, onScopeDispose, reactive, ref, shallowRef } from 'vue'
import { useI18n } from 'vue-i18n'

import { useCardSearch } from '@/entities/work-item/composables/useCardSearch.ts'
import { writeFailure } from '@/entities/work-item/utils/writeFailure.ts'

import { planningRefusal } from '@/shared/api/planningApi.ts'
import type { PlanningSpaceRef } from '@/shared/api/platformPlanningRefs.ts'
import type { PlatformUiState } from '@/shared/api/platformUiState.ts'
import { uiEmpty, uiError, uiLoading, uiReady } from '@/shared/api/platformUiState.ts'
import { typedFailure } from '@/shared/api/typedFailure.ts'
import { attachCommit, readUnattachedCommits } from '@/shared/api/unattachedCommitsApi.ts'
import type { UnattachedCommit, UnattachedCommits } from '@/shared/api/unattachedCommitsApi.ts'
import { failureSentence, saidWithin } from '@/shared/lib/failureWords.ts'
import type { FailureWords } from '@/shared/lib/failureWords.ts'
import type { ChoiceOption } from '@/shared/ui/choiceControls.ts'

type Attachment = { target: ChoiceOption } & (
  { status: 'pending' } | { reason: FailureWords; status: 'refused' } | { status: 'unknown' }
)

export const SHORT = 8
export const keyOf = (commit: UnattachedCommit) => `${commit.repository ?? ''}:${commit.hash}`

export function useVolumesCommits(
  scope: () => { project: string | null; space: PlanningSpaceRef | null },
  refresh: () => void,
) {
  const { t } = useI18n()
  const state = shallowRef<PlatformUiState<UnattachedCommits>>(uiLoading())
  const list = computed(() => (state.value.status === 'ready' ? state.value.payload : null))
  const open = ref(false)
  const unread = ref(false)
  const attaching = ref<string | null>(null)
  const cards = useCardSearch(() => ({ own: '', space: scope().space ?? undefined, anyCard: true }))
  const card = shallowRef<ChoiceOption>()
  const attachments = reactive(new Map<string, Attachment>())
  const sending = computed(
    () => attaching.value !== null && attachments.get(attaching.value)?.status === 'pending',
  )
  const options = computed(() => {
    const found = cards.options.value
    const chosen = card.value
    return chosen && !found.some((option) => option.value === chosen.value)
      ? [chosen, ...found]
      : found
  })
  const last = ref('')
  const unconfirmed = reactive(new Map<string, string>())
  const uncertain = computed(() => unconfirmed.size > 0)
  const said = computed(() => {
    const replies = new Set(unconfirmed.values())
    if (last.value) replies.add(last.value)
    if (!open.value) {
      for (const commit of list.value?.items ?? []) {
        replies.add(failureSentence(failure(commit, false)))
      }
    }
    return [...replies].filter(Boolean).join(' ')
  })
  let reconcile = false

  function failure(commit: UnattachedCommit, expanded: boolean): FailureWords {
    const attachment = attachments.get(keyOf(commit))
    if (attachment?.status !== 'refused') return ''
    return saidWithin(attachment.reason, (reason) =>
      t(expanded ? 'volumes.commits.attachFailed' : 'volumes.commits.attachFailedAt', {
        hash: commit.hash.slice(0, SHORT),
        reference: attachment.target.value,
        reason,
      }),
    )
  }

  let lifetime = new AbortController()
  onScopeDispose(() => lifetime.abort())

  function stopAttach() {
    attaching.value = null
    cards.search('')
    card.value = undefined
  }

  function reset() {
    lifetime.abort()
    lifetime = new AbortController()
    stopAttach()
    attachments.clear()
    last.value = ''
    unconfirmed.clear()
    reconcile = false
    unread.value = false
    open.value = false
    state.value = uiLoading()
  }

  async function read() {
    const { signal } = lifetime
    state.value = uiLoading()
    try {
      const { project, space } = scope()
      const result = await readUnattachedCommits(
        { project, space: space?.space_key ?? null },
        signal,
      )
      if (signal.aborted) return
      state.value = result.items.length ? uiReady(result) : uiEmpty('volumes.commits.empty')
      unread.value = false
      const present = new Set(result.items.map((item) => keyOf(item)))
      if (attaching.value !== null && !present.has(attaching.value)) stopAttach()
      for (const key of attachments.keys()) {
        if (!present.has(key)) attachments.delete(key)
      }
    } catch {
      if (signal.aborted) return
      state.value = uiError('volumes.commits.failed')
      unread.value = true
    }
  }

  function show() {
    if (open.value) return
    open.value = true
    if (state.value.status !== 'error' && (attachments.size || card.value)) return
    if (!attachments.size) {
      last.value = ''
      unconfirmed.clear()
    }
    void read()
  }

  function close() {
    open.value = false
    if (attachments.size || card.value) return
    stopAttach()
    lifetime.abort()
    lifetime = new AbortController()
  }

  function startAttach(key: string) {
    const next = attaching.value === key ? null : key
    stopAttach()
    attaching.value = next
    if (next) card.value = attachments.get(next)?.target
  }

  function choose(key: string, reference: string) {
    if (sending.value || attaching.value !== key) return
    card.value = options.value.find((option) => option.value === reference)
    attachments.delete(key)
    last.value = ''
    unconfirmed.delete(key)
  }

  /** The list without `commit`, which a card now holds. */
  function without(commit: UnattachedCommit) {
    const current = list.value
    if (!current) return
    const items = current.items.filter((one) => keyOf(one) !== keyOf(commit))
    const total = current.total - 1
    if (items.length) state.value = uiReady({ items, total })
    else if (total > 0) void read()
    else state.value = uiEmpty('volumes.commits.empty')
  }

  async function attach(commit: UnattachedCommit) {
    const key = keyOf(commit)
    const target = card.value
    if (!target || sending.value || key !== attaching.value) return
    const { signal } = lifetime
    const words = { hash: commit.hash.slice(0, SHORT), reference: target.value }
    attachments.set(key, { target, status: 'pending' })
    last.value = ''
    unconfirmed.delete(key)
    try {
      await attachCommit({
        reference: target.value,
        repository: commit.repository,
        hash: commit.hash,
      })
      if (signal.aborted) return
      attachments.delete(key)
      without(commit)
      last.value = t('volumes.commits.attached', words)
      if (attaching.value === key) stopAttach()
    } catch (error) {
      if (signal.aborted) return
      const { status } = typedFailure(error)
      if (status !== null && status >= 400 && status < 500) {
        const reason = planningRefusal(error)
          ? writeFailure(error, t)
          : t('volumes.commits.attachUnknown')
        attachments.set(key, { target, status: 'refused', reason })
        last.value = failureSentence(failure(commit, false))
        return
      }
      // A read can show that a commit left the list, but cannot prove which
      // card received it. Never replay a POST to find out.
      attachments.set(key, { target, status: 'unknown' })
      unconfirmed.set(key, t('volumes.commits.attachUnconfirmed', words))
      reconcile = true
    } finally {
      // A replacement list must include every write that was in flight with this one.
      if (
        !signal.aborted &&
        reconcile &&
        ![...attachments.values()].some((one) => one.status === 'pending')
      ) {
        reconcile = false
        void read()
      }
    }
    refresh()
  }

  return {
    state,
    list,
    open,
    unread,
    attaching,
    card,
    cards,
    options,
    failure,
    sending,
    said,
    uncertain,
    reset,
    read,
    show,
    close,
    startAttach,
    stopAttach,
    choose,
    attach,
  }
}
