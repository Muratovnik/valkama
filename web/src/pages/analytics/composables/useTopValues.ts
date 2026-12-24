/**
 * The values each of a few dimensions spent in the period of an answer, for the overview's cards
 * of first values: the same usage read, one a dimension, over the period the answer was asked for
 * and with the filters it was read with, so a card adds up to the figures above it.
 *
 * A dimension the answer itself was read by takes the answer's rows and asks nothing. The rest
 * are asked again for each new answer. Read again for the same view, a card keeps its rows until
 * its own next answer; another period or other filters clear it, since its rows would stand under
 * figures they do not add up to, and it waits unless the next answer is already cached.
 * They go through the page's shared reads (`useSharedUsage`), so a card asks nothing a tile of the
 * rail asked already, and one already answered is taken at once (`peek`). Each dimension's whole
 * answer is kept beside its rows (`answers`), for a chart that stacks the period by it: the
 * overview's chart by project.
 */
import { onScopeDispose, ref, shallowRef, watch } from 'vue'

import { useColourPlaces } from '@/pages/analytics/composables/useColourPlaces.ts'
import { useSharedUsage } from '@/pages/analytics/composables/useSharedUsage.ts'
import type { PeriodBounds } from '@/pages/analytics/utils/analyticsPeriod.ts'

import type { Usage, UsageDimension, UsageFilters, UsageRow } from '@/shared/api/analyticsApi.ts'

/** What a card has to show: the dimension's rows, or that they are being read or could not be. */
export type TopRead = UsageRow[] | 'failed' | 'loading'

/** What the rows on show were read for. */
interface Asked {
  filters: UsageFilters
  period: PeriodBounds
}

/**
 * Whether `next` is the view `last` was, read again: a live period moves on by the time between
 * two reads, while a period chosen anew starts or ends at least half its own length away.
 */
function sameView(last: Asked | null, next: Asked) {
  if (!last || JSON.stringify(last.filters) !== JSON.stringify(next.filters)) return false
  const [from, to, nextFrom, nextTo] = [last.period, next.period].flatMap((bounds) => [
    Date.parse(bounds.from),
    Date.parse(bounds.to),
  ])
  const half = Math.min(to - from, nextTo - nextFrom) / 2
  return Math.abs(nextFrom - from) < half && Math.abs(nextTo - to) < half
}

export function useTopValues(options: {
  dimensions: () => readonly UsageDimension[]
  /** The filters the answer was read with, its scope's project among them. */
  filters: () => UsageFilters
  /** The period the answer was asked for, as it was asked. */
  period: () => PeriodBounds | null
  usage: () => Usage
}) {
  const shared = useSharedUsage()
  const places = useColourPlaces()
  const reads = ref<Partial<Record<UsageDimension, TopRead>>>({})
  /** The answer of each dimension for the displayed request. */
  const answers = shallowRef<Partial<Record<UsageDimension, Usage>>>({})
  const keep = (dimension: UsageDimension, answer: Usage) => {
    answers.value = { ...answers.value, [dimension]: answer }
    reads.value[dimension] = answer.rows
  }
  let reading: AbortController | null = null
  let last: Asked | null = null

  /** Rows read for the view on show stand until the next answer; those of another one go. */
  function clearFor(next: Asked | null) {
    if (next && sameView(last, next)) {
      reads.value = Object.fromEntries(
        Object.entries(reads.value).filter(([, read]) => Array.isArray(read)),
      )
    } else {
      answers.value = {}
      reads.value = {}
    }
    last = next
  }

  async function readOne(
    dimension: UsageDimension,
    asked: { period: PeriodBounds; usage: Usage },
    signal: AbortSignal,
  ) {
    const filters = options.filters()
    const query = {
      ...asked.period,
      groupBy: [dimension],
      filters,
      compare: false,
      step: asked.usage.period.step,
    }
    const ready = shared.peek(query)
    if (ready) {
      places.take([dimension], ready, filters)
      keep(dimension, ready)
      return
    }
    reads.value[dimension] ??= 'loading'
    try {
      const answer = await shared.read(query, signal)
      if (signal.aborted) return
      places.take([dimension], answer, filters)
      keep(dimension, answer)
    } catch {
      if (signal.aborted) return
      reads.value[dimension] = 'failed'
      answers.value = { ...answers.value, [dimension]: undefined }
    }
  }

  async function read() {
    reading?.abort()
    const controller = new AbortController()
    reading = controller
    const usage = options.usage()
    const period = options.period()
    clearFor(period && { filters: options.filters(), period })
    const asked = options.dimensions().filter((dimension) => {
      if (usage.group_by[0] !== dimension) return true
      keep(dimension, usage)
      return false
    })
    if (!period) return
    await Promise.all(
      asked.map((dimension) => readOne(dimension, { period, usage }, controller.signal)),
    )
  }

  // The answer is what a card belongs to: a period chosen moves ahead of its own answer, and the
  // cards stay with the figures over them until that lands.
  watch([options.usage, () => options.dimensions().join(' ')], () => void read(), {
    immediate: true,
  })
  onScopeDispose(() => reading?.abort())

  return { answers, reads, retry: read }
}
