import { computed, ref } from 'vue'

import { customDays, localDay } from '@/shared/lib/periodDays.ts'
import type { Period, PeriodView } from '@/shared/lib/periodDays.ts'

/** What the line gives up while it has no room for all it holds. */
const order = ['words', 'gaps', 'span'] as const

/** Keep presets, custom days and the date picker on the same day as the latest query. */
export function useReportPeriod(
  view: () => PeriodView,
  change: (next: Partial<PeriodView>) => void,
) {
  /** The day the page was opened or last read on, the last a day of the reader's own can name. */
  const now = ref(new Date())
  const today = computed(() => localDay(now.value))

  function choosePeriod(period: Period) {
    change(period === 'custom' ? { period, ...customDays(now.value, view()) } : { period })
  }

  function readDate() {
    now.value = new Date()
    return now.value
  }

  return { choosePeriod, now, order, readDate, today }
}
