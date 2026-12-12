import { computed, onScopeDispose, reactive, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import type { PreviewCandidate } from '@/entities/work-item/composables/useWorkItemPreviewReads.ts'
import { useReadWorkItemPreview } from '@/entities/work-item/composables/useWorkItemReferencePreview.ts'

import { fetchSessionContext } from '@/shared/api/api.ts'
import { searchGlobalPlanningWorkItems } from '@/shared/api/planningGlobalSearchApi.ts'
import { coverageIncomplete } from '@/shared/api/planningTarget.ts'
import type { PlanningTarget } from '@/shared/api/planningTarget.ts'
import type { ShellSpace } from '@/shared/api/platformApiTypes.ts'
import { sameSpace } from '@/shared/api/platformPlanningRefs.ts'
import { workItemLinkAddress } from '@/shared/api/platformRoute.ts'
import type { SayNotice } from '@/shared/lib/notice.ts'
import { provideReferenceLinks, referenceSpaceKey } from '@/shared/lib/referenceLinks.ts'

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
 * - A session id is a link once the server's session table knows it; it is
 *   asked once per id and remembered for as long as the app runs.
 * - A path means nothing without the space its text belongs to, so it is text
 *   here. The card and the question provide the layer that answers for one.
 */
export function useAppReferenceLinks(options: {
  say: SayNotice
  openSession: (id: string) => void
  openTarget: (target: PlanningTarget) => void
  /** The store whose space a press finds first when two stores hold one key. */
  primaryScope: () => string | undefined
  /** Changing the page or reader ends any outstanding navigation from its text. */
  source?: () => unknown
  spaces: () => readonly ShellSpace[]
}) {
  const { t } = useI18n()
  /** Per session id the server answered for: whether it knows it. */
  const sessions = reactive(new Map<string, boolean>())
  /** Ids already asked about, so a render asks once and never writes what it reads. */
  const asked = new Set<string>()

  const previewRead = useReadWorkItemPreview(
    (space) => options.spaces().find((item) => sameSpace(item, space))?.name ?? null,
    options.primaryScope,
  )

  const spaces = computed(() => spacesByKey(options.spaces(), options.primaryScope()))

  function knownSession(id: string): boolean {
    if (!asked.has(id)) {
      asked.add(id)
      fetchSessionContext(id)
        .then((context) => sessions.set(id, context.resolved))
        .catch(() => sessions.set(id, false))
    }
    return sessions.get(id) === true
  }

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
      const found = await searchGlobalPlanningWorkItems(reference, request.signal)
      if (request.signal.aborted) return
      const entry = found.items.find((candidate) => candidate.item.reference === reference)
      if (entry) show(entry.target)
      else if (coverageIncomplete(found.coverage))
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
            open: () => {
              cancelOpening()
              options.openSession(value)
            },
          }
        : null
    return null
  })
}
