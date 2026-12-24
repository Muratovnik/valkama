/**
 * The space window's reads, its draft and its one save.
 *
 * Opening reads the registered projects and the space's form together; a new space reads
 * only its workflow beside the projects. While a new space's key has not been typed, the
 * server's key for the name stands in it, read again as the name changes: the window keeps
 * no copy of how a key is derived.
 *
 * A save that the server refuses leaves the draft as typed and says why in the reader's
 * language. A save whose store part stood and whose registry part was refused (a creation,
 * a rename) leaves the window open on the space as it now is, saying so, and the next save
 * is that space's edit. If the registry could not restore its files, check them before retrying.
 */
import { computed, ref, shallowRef, watch } from 'vue'
import type { Ref } from 'vue'
import { useI18n } from 'vue-i18n'

import { useTimeoutFn } from '@vueuse/core'

import {
  draftGap,
  draftOf,
  editedSpace,
  emptyDraft,
  expectedBindings,
  saveOf,
  SPACE_KEY_FORM,
} from '@/features/space-window/spaceDraft.ts'
import type { DraftOrigin, SpaceDraft } from '@/features/space-window/spaceDraft.ts'
import { useSpaceWindow } from '@/features/space-window/spaceWindowHost.ts'
import type { SpaceWindowTarget } from '@/features/space-window/spaceWindowHost.ts'

import type { PlanningSpaceRef } from '@/shared/api/platformPlanningRefs.ts'
import {
  fetchDerivedKey,
  fetchRegisteredProjects,
  fetchSpaceForm,
  saveSpace,
  spaceWindowRefusal,
} from '@/shared/api/spaceWindowApi.ts'
import type { RegisteredProject, SpaceSaved } from '@/shared/api/spaceWindowApi.ts'
import { useSpaceNames } from '@/shared/lib/spaceNames.ts'

/** What a save did, for the shell to follow: the space it made, renamed the key of or removed. */
export interface SpaceWindowOutcome {
  /** The space as it was before the save; null for a creation. */
  before: PlanningSpaceRef | null
  saved: SpaceSaved
}

const KEY_PAUSE_MS = 250

export function useSpaceWindowForm(
  target: Readonly<Ref<SpaceWindowTarget | null>>,
  done: (outcome: SpaceWindowOutcome, closes: boolean) => void,
) {
  const i18n = useI18n()
  const { t } = i18n
  const te = (key: string) => i18n.te(key)
  const spaces = useSpaceNames()
  const host = useSpaceWindow()

  const phase = ref<'reading' | 'failed' | 'ready'>('reading')
  const origin = shallowRef<DraftOrigin | null>(null)
  const draft = ref<SpaceDraft>(emptyDraft())
  const registered = shallowRef<RegisteredProject[]>([])
  const registryKnown = ref(true)
  /** Why the server gives the name no key: a code of `spaceWindow.reasons`. */
  const keyRefusal = ref<string | null>(null)
  /** The store can learn of a competing creation before the shell's directory does. */
  const rejectedKey = ref<string | null>(null)
  const saving = ref(false)
  /** A stale draft or an uncertain result needs a fresh read before another save. */
  const needsReview = ref(false)
  /** Why the last save went nowhere, in the reader's words. */
  const error = ref('')
  /** What the last save did not do although the space stands: its registry part was refused. */
  const notice = ref('')
  let reading = 0

  /** A refusal's reason in the reader's language, or the server's own words for one unforeseen. */
  function reasonOf(failure: unknown): string {
    const refusal = spaceWindowRefusal(failure)
    const code = refusal?.reason ?? refusal?.code ?? 'request_failed'
    const key = `spaceWindow.reasons.${code}`
    return te(key) ? t(key) : (refusal?.message ?? t('spaceWindow.reasons.request_failed'))
  }

  async function read(next: SpaceWindowTarget) {
    const current = ++reading
    phase.value = 'reading'
    needsReview.value = false
    error.value = ''
    notice.value = ''
    keyRefusal.value = null
    rejectedKey.value = null
    const key = next.kind === 'edit' ? next.space.space_key : null
    try {
      const [projects, form] = await Promise.all([fetchRegisteredProjects(), fetchSpaceForm(key)])
      if (current !== reading) return
      const known = ['absent', 'available'].includes(projects.registry.status)
      registryKnown.value = known
      registered.value = known ? projects.projects : []
      if (next.kind === 'edit') {
        if (form.space === null) {
          phase.value = 'failed'
          return
        }
        const start = draftOf(next.space, form.space, registered.value)
        origin.value = start.origin
        draft.value = start.draft
      } else {
        origin.value = null
        draft.value = emptyDraft()
      }
      phase.value = 'ready'
    } catch {
      if (current === reading) phase.value = 'failed'
    }
  }

  watch(
    target,
    (next) => {
      reading += 1
      if (next !== null) void read(next)
    },
    { immediate: true },
  )

  // The server's key for a new space's name, while the reader has not typed one. Every source is
  // a getter: a shallow ref among them would run this on any change of the draft, a project too.
  watch(
    [
      () => draft.value.name.trim(),
      () => draft.value.keyTyped,
      () => origin.value,
      () => phase.value,
      () => target.value,
    ],
    ([name, typed, edited, state, open], _previous, onCleanup) => {
      if (!open || edited !== null || typed || state !== 'ready') return
      // The previous name's key must not be submitted while this lookup is pending.
      draft.value.key = ''
      keyRefusal.value = null
      if (!name) return
      const controller = new AbortController()
      // Invalidate results and abort immediately. Only the next read waits for typing to stop.
      const { stop } = useTimeoutFn(() => {
        fetchDerivedKey(name, controller.signal)
          .then((answer) => {
            if (controller.signal.aborted || draft.value.keyTyped) return
            draft.value.key = answer.key ?? ''
            keyRefusal.value = answer.refusal?.code ?? null
          })
          .catch(() => {
            if (!controller.signal.aborted) keyRefusal.value = 'request_failed'
          })
      }, KEY_PAUSE_MS)
      onCleanup(() => {
        stop()
        controller.abort()
      })
    },
    { flush: 'sync' },
  )

  /** The reader typed the key: it is theirs from now on, unless they clear it. */
  function typeKey(value: string) {
    const key = value.toUpperCase().replaceAll(/\s+/gu, '')
    draft.value.key = key
    draft.value.keyTyped = key !== ''
    keyRefusal.value = null
  }

  watch(
    () => draft.value.key,
    (key) => {
      if (rejectedKey.value !== null && rejectedKey.value !== key) {
        rejectedKey.value = null
        error.value = ''
      }
    },
  )

  /** Why the key cannot be sent as it stands, in the reader's words; empty when it can. */
  const keyError = computed(() => {
    if (keyRefusal.value !== null && !draft.value.keyTyped) {
      const key = `spaceWindow.reasons.${keyRefusal.value}`
      return te(key) ? t(key) : t('spaceWindow.reasons.key_invalid')
    }
    const { key } = draft.value
    if (!key || key === origin.value?.key) return ''
    if (!SPACE_KEY_FORM.test(key)) return t('spaceWindow.reasons.key_invalid')
    if (key === rejectedKey.value) return t('spaceWindow.replaceKey')
    // Attached stores can use the same key. Only the writable store is edited here.
    const taken = spaces.value.some((space) => space.space_key === key && host?.editable(space))
    return taken ? t('spaceWindow.reasons.key_taken') : ''
  })

  /**
   * Every reason `keyError` can come to say, for the room the key's field holds for them: a
   * typed key's form, and for a new space why the server gives its name no key, or the form
   * where a reason has no words of its own.
   */
  const keyReasons = computed(() => [
    t('spaceWindow.reasons.key_invalid'),
    t('spaceWindow.reasons.key_taken'),
    t('spaceWindow.replaceKey'),
    ...(origin.value === null
      ? [t('spaceWindow.reasons.key_underivable'), t('spaceWindow.reasons.request_failed')]
      : []),
  ])

  const gap = computed(() => draftGap(draft.value))

  async function send(save: Parameters<typeof saveSpace>[0], before: PlanningSpaceRef | null) {
    if (saving.value || needsReview.value) return
    saving.value = true
    error.value = ''
    try {
      const saved = await saveSpace(save)
      const refused = saved.registry.status === 'refused'
      if (refused) {
        if (!saved.space_ref || !saved.space) {
          needsReview.value = true
          error.value = t('spaceWindow.unconfirmed')
          return
        }
        if (saved.registry.reason === 'registry_restore_failed') {
          needsReview.value = true
          notice.value = ''
          error.value = t('spaceWindow.savedCheckBindings', { key: saved.space_ref.space_key })
        } else {
          notice.value = t(
            before === null ? 'spaceWindow.bindRefused' : 'spaceWindow.editBindRefused',
            {
              key: saved.space_ref.space_key,
              reason: registryReason(saved),
            },
          )
        }
        origin.value = {
          ref: saved.space_ref,
          id: saved.space.planning_space_id,
          name: saved.space.name,
          key: saved.space_ref.space_key,
          keyLocked: origin.value?.keyLocked ?? false,
          workItems: origin.value?.workItems ?? 0,
          projects: origin.value?.projects ?? [],
          default: origin.value?.default ?? null,
        }
        draft.value.keyTyped = true
      } else notice.value = ''
      done({ saved, before }, !refused)
    } catch (error_) {
      refuseSave(error_, save)
    } finally {
      saving.value = false
    }
  }

  function refuseSave(error_: unknown, save: Parameters<typeof saveSpace>[0]) {
    const refusal = spaceWindowRefusal(error_)
    if (refusal?.reason === 'registry_restore_failed') {
      needsReview.value = true
      error.value = t('spaceWindow.unchangedCheckBindings')
    } else if (refusal?.code === 'registry_diverged') {
      needsReview.value = true
      error.value = t('spaceWindow.reasons.registry_diverged')
    } else if (
      !refusal ||
      refusal.code === 'request_failed' ||
      (refusal.status >= 500 && refusal.code !== 'store_refused')
    ) {
      needsReview.value = true
      error.value = t('spaceWindow.unconfirmed')
    } else {
      if ((refusal.code === 'key_taken' || refusal.reason === 'key_bound') && 'key' in save)
        rejectedKey.value = save.key
      needsReview.value =
        refusal.code === 'registry_changed' ||
        refusal.reason === 'registry_incomplete' ||
        refusal.code === 'space_changed' ||
        refusal.code === 'space_missing'
      error.value = t('spaceWindow.refused', { reason: reasonOf(error_) })
    }
    if (needsReview.value) notice.value = ''
  }

  /** The registry's reason for a refused part, in the reader's words where they have it. */
  function registryReason(saved: SpaceSaved): string {
    const key = `spaceWindow.reasons.${saved.registry.reason ?? 'request_failed'}`
    return te(key) ? t(key) : (saved.registry.message ?? t('spaceWindow.reasons.request_failed'))
  }

  function save() {
    if (gap.value !== null || keyError.value) return
    const change = saveOf(draft.value, origin.value, registered.value)
    if (!registryKnown.value && 'expected_registry' in change) return
    void send(change, origin.value?.ref ?? null)
  }

  function remove() {
    const edited = origin.value
    if (!registryKnown.value || edited === null || edited.workItems !== 0) return
    const expected = expectedBindings(registered.value, edited)
    void send({ ...editedSpace(edited), remove: true, expected_registry: expected }, edited.ref)
  }

  function retry() {
    if (target.value !== null) void read(target.value)
  }

  return {
    draft,
    error,
    gap,
    keyError,
    keyReasons,
    needsReview,
    notice,
    origin,
    phase,
    registered,
    registryKnown,
    remove,
    retry,
    save,
    saving,
    typeKey,
  }
}
