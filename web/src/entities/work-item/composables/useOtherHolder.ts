/**
 * Whose work a person's write takes a task out of. Putting a task off, moving it out of its goal,
 * converting it and splitting a part off it each end or narrow the work of whoever holds it, and
 * the server refuses them on a task somebody else holds unless the write says it knows (`force`).
 * So the question says who holds it and what they lose, and the write sent from there carries
 * that knowledge: the person confirmed it by the press. A claim nobody stands behind any more
 * is in nobody's way, there as here.
 */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import type { WorkItem } from '@/shared/api/planningModel.ts'
import { isWebAuthor } from '@/shared/api/webAuthor.ts'
import { useSessionNames } from '@/shared/lib/sessionNames.ts'

export function useOtherHolder(item: () => WorkItem, losing: 'parts' | 'task') {
  const { t } = useI18n()
  const { holderName } = useSessionNames()
  const holder = computed(() => {
    const { claim, open } = item()
    return !open || !claim || claim.state === 'stale' || isWebAuthor(claim.holder)
      ? null
      : claim.holder
  })
  /** Who holds it and what they lose, or nothing where nobody else does. */
  const notice = computed(() =>
    holder.value === null
      ? ''
      : t(`workItem.otherHolder.${losing}`, { holder: holderName(holder.value) }),
  )
  /** What the write carries of it. */
  const knowing = () => (holder.value === null ? {} : { force: true as const })
  return { knowing, notice }
}
