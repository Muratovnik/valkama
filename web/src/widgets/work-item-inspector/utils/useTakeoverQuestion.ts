import { computed, ref, watch } from 'vue'
import type { Ref } from 'vue'
import { useI18n } from 'vue-i18n'

import type { WorkItem } from '@/shared/api/planningModel.ts'
import { isWebAuthor } from '@/shared/api/webAuthor.ts'
import { useSessionNames } from '@/shared/lib/sessionNames.ts'
import type { MenuEntry } from '@/shared/ui/menuEntries.ts'

/**
 * The takeover lives in More. The server clears a stale lease before accepting a
 * plain claim. Only a current holder needs the question and an explicit override.
 * A menu choice may run after the menu closes, so recheck the holder at that point.
 */
export function useTakeoverQuestion(
  item: Readonly<Ref<WorkItem | null>>,
  busy: Readonly<Ref<boolean>>,
  claim: () => void,
  takeOver: (revision: number) => void,
) {
  const { t } = useI18n()
  const { holderName } = useSessionNames()
  const asked = ref<number | null>(null)
  const keep = () => {
    asked.value = null
  }
  const holder = computed(() => {
    const current = item.value
    return current?.open && current.claim_ref && !isWebAuthor(current.claim_ref)
      ? current.claim_ref
      : null
  })
  const stale = computed(() => item.value?.claim_state === 'stale')
  watch([holder, stale, () => item.value?.work_item_id], keep)

  const entry = computed<MenuEntry | null>(() => {
    const other = holder.value
    if (!other) return null
    const abandoned = stale.value
    const id = item.value?.work_item_id
    const revision = item.value?.revision
    return {
      kind: 'action',
      key: 'takeover',
      label: t(abandoned ? 'workItem.lease.takeOver' : 'workItem.takeOver'),
      disabled: busy.value || asked.value !== null,
      opens: true,
      select() {
        if (busy.value || asked.value !== null || id !== item.value?.work_item_id) return
        if (revision === undefined || revision !== item.value?.revision) return
        if (other !== holder.value || abandoned !== stale.value) return
        if (abandoned) claim()
        else asked.value = revision
      },
    }
  })

  return {
    entry,
    confirm: () => {
      const revision = asked.value
      if (revision === null || !holder.value || stale.value || busy.value) return
      keep()
      takeOver(revision)
    },
    keep,
    question: computed(() =>
      asked.value !== null && holder.value
        ? t('workItem.takeOverQuestion', { holder: holderName(holder.value) })
        : '',
    ),
  }
}
