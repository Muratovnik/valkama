import { computed, shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import type { BeforeSteps } from '@/pages/analytics/composables/usePeriodBefore.ts'
import { useSharedUsage } from '@/pages/analytics/composables/useSharedUsage.ts'
import { named, offsetOf } from '@/pages/analytics/utils/readMoments.ts'

import type { Usage, UsageReadFilters } from '@/shared/api/analyticsApi.ts'

type Point = Usage['series'][number]
type Pair = { current: Point; notes: string[]; previous?: Point }

const midnight = (point: Point) => {
  const day = named(point.start)
  return day.setUTCHours(0, 0, 0, 0)
}

function hours(point: Point) {
  const start = Date.parse(point.start)
  const from = named(point.start).getTime() - midnight(point)
  const duration = Date.parse(point.end) - start
  return { start, from, to: from + duration, duration }
}

const clock = (ms: number) => new Date(ms).toISOString().slice(11, 19)

/** The server splits ledger entries at exact bounds. Keep the original day keys for drill-down. */
export function useDayPairs(
  props: {
    usage: Usage
    before?: BeforeSteps | null
    filters?: UsageReadFilters
  },
  duration: (seconds: number) => string,
) {
  const shared = useSharedUsage()
  const { t, locale } = useI18n()
  const pairs = shallowRef<Pair[]>([])
  watch(
    [() => props.usage, () => props.before, () => props.filters, locale],
    ([usage, before, filters], _, cleanup) => {
      const controller = new AbortController()
      cleanup(() => controller.abort())
      const { signal } = controller
      async function portion(point: Point, from: number, to: number, current: boolean) {
        const span = hours(point)
        if (span.from === from && span.to === to) return point
        if (!filters) return null
        const start = span.start + from - span.from
        const end = start + to - from
        const answer = await shared.read(
          {
            from: new Date(start).toISOString(),
            to: new Date(end).toISOString(),
            utcOffset: offsetOf(point.start),
            filters,
            step: 'day',
            compare: false,
            groupBy: current ? usage.group_by : [],
          },
          signal,
        )
        const slice = answer.series[0]
        return slice && Date.parse(slice.start) === start && Date.parse(slice.end) === end
          ? { ...slice, start: point.start, end: point.end }
          : null
      }

      const result: Pair[] = usage.series.map((current, index) => {
        const previous = Array.isArray(before) ? before[index] : undefined
        if (!previous || usage.period.step !== 'day') return { current, previous, notes: [] }
        const a = hours(current)
        const b = hours(previous)
        if (a.from === b.from && a.to === b.to) return { current, previous, notes: [] }
        const from = Math.max(a.from, b.from)
        const to = Math.min(a.to, b.to)
        const unavailable = t('analytics.days.incomparable', {
          current: duration(a.duration / 1000),
          previous: duration(b.duration / 1000),
        })
        if (from < to && filters) {
          void Promise.all([portion(current, from, to, true), portion(previous, from, to, false)])
            .then(([now, was]) => {
              if (signal.aborted || !now || !was) return
              const next = pairs.value.slice()
              next[index] = {
                current: now,
                previous: was,
                notes: [t('analytics.days.common', { from: clock(from), to: clock(to) })],
              }
              pairs.value = next
            })
            .catch(() => {
              /* The unmatched durations remain visible. */
            })
        }
        return { current, notes: [unavailable] }
      })
      pairs.value = result
    },
    { immediate: true },
  )
  const columns = computed(() => ({
    ...props.usage,
    series: pairs.value.map((pair) => pair.current),
  }))
  return { pairs, columns }
}
