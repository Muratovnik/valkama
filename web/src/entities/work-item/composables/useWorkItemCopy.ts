import { watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { workItemAddress } from '@/entities/work-item/utils/workItemAddress.ts'

import type { PlanningTarget } from '@/shared/api/planningTarget.ts'
import { useCopyNote } from '@/shared/lib/copyNote.ts'

/**
 * Copying a work item's number or its address on this origin, which
 * opens the card wherever it is followed: the desktop app has no address bar to take it from.
 * Each says what happened in a note, and a clipboard that refuses is said as refused
 * (`useCopyNote`). A card's head and the card a reference shows both copy through this, with the
 * same words.
 */
export function useWorkItemCopy(
  reference: () => string,
  target: () => PlanningTarget | null | undefined,
) {
  const { t } = useI18n()
  const { clear, copy, failed, note } = useCopyNote()

  /** Put `text` on the clipboard and say whether it got there. */
  const copyAs = (text: string, done: string, refused: string) => {
    const words = { reference: reference() }
    return copy(text, t(done, words), t(refused, words))
  }

  // One card shows at a time and moves from reference to reference: a note is about the last one.
  watch([reference, () => target()?.space_ref.data_scope_id], clear)

  return {
    failed,
    note,
    copyReference: () =>
      copyAs(reference(), 'workItem.head.referenceCopied', 'workItem.head.referenceCopyFailed'),
    copyLink: () =>
      copyAs(
        workItemAddress(location.origin, reference(), target()),
        'workItem.head.linkCopied',
        'workItem.head.linkCopyFailed',
      ),
  }
}
