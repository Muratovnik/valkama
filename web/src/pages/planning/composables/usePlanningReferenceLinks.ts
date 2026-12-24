import { computed, toValue } from 'vue'
import type { MaybeRefOrGetter } from 'vue'
import { useI18n } from 'vue-i18n'

import { useWorkItemReferencePreview } from '@/entities/work-item/composables/useWorkItemReferencePreview.ts'
import { waitingOn } from '@/entities/work-item/utils/waiting.ts'
import { workItemAddress } from '@/entities/work-item/utils/workItemAddress.ts'

import type { PlanningReadModel } from '@/shared/api/planningModel.ts'
import { planningTargetRoute } from '@/shared/api/planningTarget.ts'
import type { EntityRef } from '@/shared/api/platformEntityRef.ts'
import { planningWorkItemEntity } from '@/shared/api/platformPlanningRefs.ts'
import type { PlanningSpaceRef } from '@/shared/api/platformPlanningRefs.ts'
import type { PlatformRoute } from '@/shared/api/platformRoute.ts'
import { provideReferenceLinks, referenceSpaceKey } from '@/shared/lib/referenceLinks.ts'

/**
 * The open space's layer of reference links.
 *
 * A reference to this space links only to an item the space holds; one it does
 * not hold is text, whatever its shape, because the read model is the whole
 * space and a number missing from it is missing. Another space's reference,
 * and everything that is not a work item, is the shell's to answer. Where the
 * space is not held whole, still loading or beside no board, the shell says what
 * the reference is, in this space, and it opens here all the same.
 *
 * What a reference shows on hover is what the model holds, read afresh each time
 * it is drawn, so it needs no request and follows the stream while it is open.
 */
export function usePlanningReferenceLinks(
  space: MaybeRefOrGetter<PlanningSpaceRef | undefined>,
  model: MaybeRefOrGetter<PlanningReadModel | null>,
  writable: MaybeRefOrGetter<boolean>,
  open: (reference: string) => void,
) {
  const { t } = useI18n()
  const previewOf = useWorkItemReferencePreview()
  const held = computed(
    () => new Map(toValue(model)?.work_items.map((item) => [item.reference, item]) ?? []),
  )
  const waiting = computed(() => {
    const read = toValue(model)
    return read ? waitingOn(read.links, read.work_items) : new Map<string, string>()
  })
  provideReferenceLinks((reference, parent) => {
    const bound = toValue(space)
    const owned =
      reference.kind === 'work-item' &&
      bound !== undefined &&
      referenceSpaceKey(reference.value) === bound.space_key
    if (!owned) return parent(reference)
    const target = { space_ref: bound, reference: reference.value, writable: toValue(writable) }
    const href = workItemAddress('', reference.value, target)
    if (toValue(model) === null && !reference.written) {
      const { value } = reference
      const link = parent({ kind: 'scoped-item', href, space: bound, value, written: value })
      return link && { title: link.title, href, preview: link.preview, open: () => open(value) }
    }
    // Explicit /open addresses look in the primary store first, even on an attached board.
    if (reference.written && (!toValue(writable) || !held.value.has(reference.value)))
      return parent(reference)
    if (!held.value.has(reference.value)) return null
    return {
      title: t('textLinks.openItem', { reference: reference.value }),
      href,
      open: () => open(reference.value),
      preview: previewOf(() => {
        const item = held.value.get(reference.value) ?? null
        return {
          reference: reference.value,
          target,
          item,
          waitingOn: item ? waiting.value.get(item.work_item_id) : null,
        }
      }),
    }
  })
}

/** A foreign card keeps its store and names its own space; Back keeps the source tab. */
export function showPlanningCard(
  space: PlanningSpaceRef | undefined,
  reference: string | null,
  writable: boolean,
  emit: { (event: 'entity', entity?: EntityRef): void; (event: 'go', route: PlatformRoute): void },
) {
  if (space === undefined) return
  const key = reference === null ? space.space_key : referenceSpaceKey(reference)
  if (reference !== null && key !== space.space_key) {
    const target = { reference, space_ref: { ...space, space_key: key }, writable }
    emit('go', planningTargetRoute(target))
    return
  }
  emit(
    'entity',
    reference === null ? undefined : planningWorkItemEntity({ space_ref: space, reference }),
  )
}
