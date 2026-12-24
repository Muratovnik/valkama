/**
 * Keeping an item in the side panel's list of work, from a menu: whether it is kept, and the
 * entry that turns that. A pin writes nothing to the item's history, and what came of it is said
 * in the shell's corner.
 *
 * Whether the item is pinned is the live-work frame's to say, so until a frame has arrived there
 * is no entry.
 */
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'

import type { SayNotice } from '@/shared/lib/notice.ts'
import { useLiveWorkStore } from '@/shared/stores/liveWorkStore.ts'
import type { MenuEntry } from '@/shared/ui/menuEntries.ts'

/** `say` is the shell's own way of saying (`useOpenNotice`), which each menu's widget is handed. */
export function useWorkPin(reference: () => string, say: SayNotice) {
  const { t } = useI18n()
  const store = useLiveWorkStore()
  const busy = ref(false)
  const pinned = computed(() => store.pinned(reference()))

  async function pin(on: boolean) {
    const named = reference()
    if (busy.value || pinned.value === null || on === pinned.value) return
    busy.value = true
    try {
      await store.pin(named, on)
      say(t(on ? 'liveWork.pinned' : 'liveWork.unpinned', { reference: named }), 'done')
    } catch {
      say(t('liveWork.pinFailed'), 'refused')
    } finally {
      busy.value = false
    }
  }
  /** The menu entry, with a check while the item is kept; null until the frame can say. */
  const entry = computed((): MenuEntry | null =>
    pinned.value === null
      ? null
      : {
          kind: 'toggle',
          key: 'pin',
          label: t('liveWork.pin'),
          icon: 'pin',
          checked: pinned.value,
          disabled: busy.value,
          select: (on) => void pin(on),
        },
  )
  return { entry }
}
