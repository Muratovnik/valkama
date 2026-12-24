import { computed } from 'vue'

import { useStorage } from '@vueuse/core'

/** What the work came to by the day, what the agents answered, or how the work goes. */
export const EVENT_LISTS = ['outcomes', 'replies', 'course'] as const
type EventList = (typeof EVENT_LISTS)[number]

/**
 * Which of the latest events the home page tells, kept on this device: the list and the key of
 * the one space it is narrowed to, null for all. A key `offers` refuses, of a space since gone,
 * reads as all and stays kept, so the space list arriving late loses no choice.
 */
export function useEventsChoice(offers: (space: string) => boolean) {
  const kept = useStorage<{ kind?: unknown; space?: unknown }>(
    'valkama-home-events',
    {},
    typeof localStorage === 'undefined' ? undefined : localStorage,
    {
      writeDefaults: false,
      onError() {
        // Storage that refuses the write keeps the choice for as long as the page.
      },
    },
  )
  const kind = computed<EventList>({
    get: () => EVENT_LISTS.find((one) => one === kept.value?.kind) ?? 'outcomes',
    set: (next) => (kept.value = { ...kept.value, kind: next }),
  })
  const space = computed<string | null>({
    get() {
      const key = kept.value?.space
      return typeof key === 'string' && offers(key) ? key : null
    },
    set: (next) => (kept.value = { ...kept.value, space: next }),
  })
  return { kind, space }
}
