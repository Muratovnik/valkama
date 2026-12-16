import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'

import { customDays, localDay, PERIODS } from '@/shared/lib/periodDays.ts'
import type { Period, PeriodView } from '@/shared/lib/periodDays.ts'

/** What the line gives up while it has no room for all it holds. */
const order = ['words', 'gaps', 'span'] as const

/** Keep presets, custom days and the date picker on the same day as the latest query. */
export function useReportPeriod(
  section: 'decisions' | 'volumes',
  view: () => PeriodView,
  change: (next: Partial<PeriodView>) => void,
) {
  const { t } = useI18n()
  /** The day the page was opened or last read on, the last a day of the reader's own can name. */
  const now = ref(new Date())
  const today = computed(() => localDay(now.value))

  const periods = computed(() =>
    PERIODS.map((value) => ({ value, label: t(`${section}.period.${value}`) })),
  )
  const barWords = computed(() => ({
    from: t(`${section}.period.from`),
    label: t(`${section}.period.label`),
    reversed: t(`${section}.period.reversed`),
    to: t(`${section}.period.to`),
  }))
  function choosePeriod(period: Period) {
    change(period === 'custom' ? { period, ...customDays(now.value, view()) } : { period })
  }

  function readDate() {
    now.value = new Date()
    return now.value
  }

  return { barWords, choosePeriod, now, order, periods, readDate, today }
}
