import { computed, onScopeDispose, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { resolveWorkItemReference } from '@/features/work-item-link/workItemLink.ts'

import type { PreviewCandidate } from '@/entities/work-item/composables/useWorkItemPreviewReads.ts'
import { useReadWorkItemPreview } from '@/entities/work-item/composables/useWorkItemReferencePreview.ts'

import type { PlanningTarget } from '@/shared/api/planningTarget.ts'
import type { ShellSpace } from '@/shared/api/platformApiTypes.ts'
import { sameSpace } from '@/shared/api/platformPlanningRefs.ts'
import { workItemLinkAddress } from '@/shared/api/platformRoute.ts'
import type { SayNotice } from '@/shared/lib/notice.ts'
import { provideReferenceLinks, referenceSpaceKey } from '@/shared/lib/referenceLinks.ts'
import type { ReferencePreview } from '@/shared/lib/referenceLinks.ts'
import { knownSession, useSessionNames } from '@/shared/lib/sessionNames.ts'

/** Every space this workstation lists, by its key, where a press looks first leading. */
function spacesByKey(spaces: readonly ShellSpace[], primary: string | undefined) {
  const keys = new Map<string, PreviewCandidate[]>()
  for (const { data_scope_id, space_key } of spaces) {
    const found = keys.get(space_key) ?? []
    const candidate = { space_ref: { data_scope_id, space_key } }
    if (data_scope_id === primary) found.unshift(candidate)
    else found.push(candidate)
    keys.set(space_key, found)
  }
  return keys
}

/**
 * The top layer of reference links: what the shell can answer from anywhere.
 *
 * - A work item reference is a link when its key names a space this
 *   installation knows; `SHA-256` names none and stays text. Opening it
 *   asks the global search for that exact reference — the finder's own path —
 *   and opens what it finds, or says it found nothing. Its address is the item's
 *   short one, `/open/<number>`, which the server leads to the same card by the
 *   same order of stores, for a press that goes elsewhere. The open space answers
 *   for its own references below this layer, from the items it holds. Resting
 *   on it reads the item from the spaces that key names, the primary store first
 *   because that is where a press would find it.
 * - A session id is a link once the server names it, and brings up the same card its
 *   name does everywhere else.
 * - A path means nothing without the space its text belongs to, so it is text
 *   here. The card and the question provide the layer that answers for one.
 */
export function useAppReferenceLinks(options: {
  say: SayNotice
  openSession: (id: string) => void
  openTarget: (target: PlanningTarget) => void
  /** The store whose space a press finds first when two stores hold one key. */
  primaryScope: () => string | undefined
  /** The card of a conversation. */
  sessionPreview?: (target: { session_id: string }) => ReferencePreview
  /** Changing the page or reader ends any outstanding navigation from its text. */
  source?: () => unknown
  spaces: () => readonly ShellSpace[]
}) {
  const { t } = useI18n()
  const { nameOf } = useSessionNames()
  const previewRead = useReadWorkItemPreview(
    (space) => options.spaces().find((item) => sameSpace(item, space))?.name ?? null,
    options.primaryScope,
  )

  const spaces = computed(() => spacesByKey(options.spaces(), options.primaryScope()))

  let resolving: AbortController | null = null
  function cancelOpening() {
    resolving?.abort()
    resolving = null
  }
  if (options.source) watch(options.source, cancelOpening, { flush: 'sync' })
  onScopeDispose(cancelOpening)

  async function openReference(reference: string, show = options.openTarget) {
    cancelOpening()
    const request = new AbortController()
    resolving = request
    try {
      const found = await resolveWorkItemReference(reference, request.signal)
      if (request.signal.aborted) return
      if (found.kind === 'found') show(found.target)
      else if (found.kind === 'unreadable')
        options.say(t('textLinks.incomplete', { reference }), 'refused')
      else options.say(t('textLinks.notFound', { reference }), 'refused')
    } catch {
      if (!request.signal.aborted)
        options.say(t('textLinks.lookupFailed', { reference }), 'refused')
    } finally {
      if (resolving === request) resolving = null
    }
  }

  provideReferenceLinks((reference) => {
    const { kind, value } = reference
    if (kind === 'scoped-item') {
      const { space, href } = reference
      if (!options.spaces().some((held) => sameSpace(held, space))) return null
      function openItem(show: (target: PlanningTarget) => void) {
        cancelOpening()
        show({
          reference: value,
          space_ref: space,
          writable: options.primaryScope() === space.data_scope_id,
        })
      }
      return {
        title: t('textLinks.openItem', { reference: value }),
        href,
        openItem,
        open: () => openItem(options.openTarget),
        preview: previewRead(value, [{ space_ref: space }]),
      }
    }
    if (kind === 'work-item') {
      const candidates = spaces.value.get(referenceSpaceKey(value))
      return candidates
        ? {
            title: t('textLinks.openItem', { reference: value }),
            href: workItemLinkAddress('', value),
            open: () => void openReference(value),
            openItem: (show) => void openReference(value, show),
            preview: previewRead(value, candidates),
          }
        : null
    }
    if (kind === 'session')
      return knownSession(value)
        ? {
            title: t('textLinks.openSession'),
            name: nameOf(value) || undefined,
            open: () => {
              cancelOpening()
              options.openSession(value)
            },
            preview: options.sessionPreview?.({ session_id: value }),
          }
        : null
    return null
  })
}
