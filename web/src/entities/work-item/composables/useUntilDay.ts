import { ref, watch } from 'vue'

import { localDay } from '@/shared/lib/periodDays.ts'
import { useMinuteClock } from '@/shared/lib/useMinuteClock.ts'

/** A press may come after midnight but before the next tick, or after the tab slept. */
export function useUntilDay() {
  const today = ref(localDay(new Date()))
  function refreshDay() {
    today.value = localDay(new Date())
  }
  watch(useMinuteClock(), refreshDay)
  return { today, refreshDay }
}
