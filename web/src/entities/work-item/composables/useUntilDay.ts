import { ref, watch } from 'vue'

import { useMinuteClock } from '@/shared/lib/useMinuteClock.ts'

/** A day comes at its midnight in UTC, so the first one still to come is the day after UTC's. */
function comingDay() {
  const day = new Date()
  day.setUTCDate(day.getUTCDate() + 1)
  return day.toISOString().slice(0, 10)
}

/**
 * The first day work can be put off until. Offered from the reader's own today, the service
 * refused that day, which had come already. A press may come after midnight but before the next
 * tick, or after the tab slept.
 */
export function useUntilDay() {
  const firstDay = ref(comingDay())
  function refreshDay() {
    firstDay.value = comingDay()
  }
  watch(useMinuteClock(), refreshDay)
  return { firstDay, refreshDay }
}
