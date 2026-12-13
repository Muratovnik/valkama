/**
 * A period belongs to the page's numbers. It may temporarily leave the page without
 * a payload, but it does not change the commits' scope or cancel a write. Keep the
 * list, selection and reply with the page for the lifetime of that scope.
 */
import { computed, onScopeDispose, ref, shallowRef } from 'vue'
import { useI18n } from 'vue-i18n'

import { useCardSearch } from '@/entities/work-item/composables/useCardSearch.ts'

import { planningRefusal } from '@/shared/api/planningApi.ts'
import type { PlanningSpaceRef } from '@/shared/api/platformPlanningRefs.ts'
import type { PlatformUiState } from '@/shared/api/platformUiState.ts'
import { uiEmpty, uiError, uiLoading, uiReady } from '@/shared/api/platformUiState.ts'
import { typedFailure } from '@/shared/api/typedFailure.ts'
import { attachCommit, readUnattachedCommits } from '@/shared/api/unattachedCommitsApi.ts'
import type { UnattachedCommit, UnattachedCommits } from '@/shared/api/unattachedCommitsApi.ts'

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
  // The chosen label must outlive the combobox, too. Its value alone is not
  // enough to render the selected card after a collapse or a period change.
  const cards = useCardSearch(() => ({ own: '', space: scope().space ?? undefined, anyCard: true }))
  const card = ref('')
  const failure = ref('')
  const sending = ref(false)
  const said = ref('')
  const uncertain = ref(false)
  const notice = computed(() => failure.value || said.value)

  let lifetime = new AbortController()
  onScopeDispose(() => lifetime.abort())

  function stopAttach() {
    attaching.value = null
    cards.search('')
    cards.choose('')
    card.value = ''
    failure.value = ''
    uncertain.value = false
    said.value = ''
  }

  function reset() {
    lifetime.abort()
    lifetime = new AbortController()
    stopAttach()
    sending.value = false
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
      if (!result.items.some((one) => keyOf(one) === attaching.value)) attaching.value = null
    } catch {
      if (signal.aborted) return
      state.value = uiError('volumes.commits.failed')
      unread.value = true
    }
  }

  function toggle() {
    open.value = !open.value
    if (sending.value || failure.value) return
    // Keep a possible retry on the chosen card. Reopening can verify the row
    // after a failed read, or discover that the commit is no longer listed.
    if (uncertain.value && attaching.value !== null) {
      if (open.value && state.value.status !== 'loading') void read()
      return
    }
    stopAttach()
    if (open.value) void read()
    else {
      lifetime.abort()
      lifetime = new AbortController()
      state.value = uiLoading()
    }
  }

  function startAttach(key: string) {
    if (sending.value) return
    const next = attaching.value === key ? null : key
    stopAttach()
    attaching.value = next
  }

  function choose(reference: string) {
    cards.choose(reference)
    card.value = reference
    failure.value = ''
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
    const reference = card.value
    if (!reference || sending.value || keyOf(commit) !== attaching.value) return
    const { signal } = lifetime
    const words = { hash: commit.hash.slice(0, SHORT), reference }
    sending.value = true
    failure.value = ''
    uncertain.value = false
    said.value = ''
    try {
      await attachCommit({ reference, repository: commit.repository, hash: commit.hash })
      if (signal.aborted) return
      without(commit)
      said.value = t('volumes.commits.attached', words)
      attaching.value = null
    } catch (error) {
      if (signal.aborted) return
      const { status } = typedFailure(error)
      if (status !== null && status >= 400 && status < 500) {
        failure.value = t('volumes.commits.attachFailed', {
          reason: planningRefusal(error)?.message ?? t('volumes.commits.attachUnknown'),
        })
        return
      }
      // A read can show that a commit left the list, but cannot prove which
      // card received it. Never replay a POST to find out.
      uncertain.value = true
      said.value = t('volumes.commits.attachUnconfirmed', words)
      void read()
    } finally {
      if (!signal.aborted) sending.value = false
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
    failure,
    sending,
    said,
    uncertain,
    notice,
    reset,
    read,
    toggle,
    startAttach,
    stopAttach,
    choose,
    attach,
  }
}
