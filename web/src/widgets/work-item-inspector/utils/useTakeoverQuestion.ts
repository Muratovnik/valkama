import { computed, ref, watch } from 'vue'
import type { Ref } from 'vue'
import { useI18n } from 'vue-i18n'

import type { WorkItem } from '@/shared/api/planningModel.ts'
import { isWebAuthor } from '@/shared/api/webAuthor.ts'
import { holderName } from '@/shared/lib/actor.ts'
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
  takeOver: () => void,
) {
  const { t } = useI18n()
  const asked = ref(false)
  const keep = () => {
    asked.value = false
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
    return {
      kind: 'action',
      key: 'takeover',
      label: t(abandoned ? 'workItem.lease.takeOver' : 'workItem.takeOver'),
      disabled: busy.value || asked.value,
      opens: true,
      select() {
        if (busy.value || asked.value || id !== item.value?.work_item_id) return
        if (other !== holder.value || abandoned !== stale.value) return
        if (abandoned) claim()
        else asked.value = true
      },
    }
  })

  return {
    entry,
    confirm: () => {
      if (!asked.value || !holder.value || stale.value || busy.value) return
      keep()
      takeOver()
    },
    keep,
    question: computed(() =>
      asked.value && holder.value
        ? t('workItem.takeOverQuestion', { holder: holderName(holder.value) })
        : '',
    ),
  }
}
