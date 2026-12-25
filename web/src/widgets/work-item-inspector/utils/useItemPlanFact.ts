import { computed, onBeforeUnmount, shallowRef, watch } from 'vue'

import type { InspectorUsage } from '@/widgets/work-item-inspector/utils/useInspectorRecord.ts'

import { readItemPlanFact, readPlanFact } from '@/shared/api/planFactApi.ts'
import type { ItemPlanFact, PlanFactComparison } from '@/shared/api/planFactApi.ts'
import { TASK_KINDS } from '@/shared/api/volumesReadApi.ts'
import { createLastReads } from '@/shared/lib/lastReads.ts'

const facts = createLastReads<ItemPlanFact>()
const histories = createLastReads<PlanFactComparison>()

/**
 * A task's estimates beside what it took, read while its Analytics tab is open: when it opens and
 * again each time the card's own numbers have been read (`useSessionUsage` does the same). The last
 * answer stands until the next, so a tab opened again draws at once.
 *
 * How long tasks like an open one took to close is history, read apart and once: of its project and
 * kind, or of its kind in the whole store where those are too few. Agent time does not foretell it.
 */
export function useItemPlanFact(inspector: InspectorUsage | null) {
  const target = () => {
    const task = inspector?.readable() ? inspector.task() : null
    return task ? (inspector?.reference() ?? null) : null
  }
  const fact = shallowRef<ItemPlanFact | null>(null)
  const history = shallowRef<PlanFactComparison | null>(null)
  const failed = shallowRef(false)
  let controller: AbortController | undefined

  async function readHistory(signal: AbortSignal) {
    const kind = TASK_KINDS.find((one) => one === inspector?.task()?.kind)
    if (!kind) return
    history.value = histories.last(kind)
    try {
      const answer = await readPlanFact(
        { kinds: [kind], labels: [], project: null, space: null },
        signal,
      )
      if (signal.aborted) return
      histories.keep(kind, answer)
      history.value = answer
    } catch {
      // The card's own numbers stand; only the usual time to close is not said.
    }
  }

  async function read() {
    controller?.abort()
    const asked = target()
    if (asked === null) return
    const { signal } = (controller = new AbortController())
    try {
      const answer = await readItemPlanFact(asked, signal)
      if (signal.aborted) return
      facts.keep(asked, answer)
      fact.value = answer
      failed.value = false
      const open = answer.closed_at === null && answer.estimates.length > 0
      if (open && !history.value) await readHistory(signal)
    } catch {
      if (!signal.aborted) failed.value = true
    }
  }

  watch(
    target,
    (asked) => {
      fact.value = asked === null ? null : facts.last(asked)
      history.value = null
      failed.value = false
    },
    { immediate: true },
  )
  watch(() => `${target() ?? ''}|${inspector?.read.version.value ?? 0}`, read, { immediate: true })
  onBeforeUnmount(() => controller?.abort())

  /** In how long 85 of a hundred tasks like this one closed, and of how many; null with too few. */
  const usual = computed(() => {
    const projects = inspector?.task()?.projects ?? []
    const own = history.value?.by_project_kind.find(
      (row) => projects.length === 1 && row.project.id === projects[0],
    )
    const row = own?.calendar_seconds ? own : history.value?.total
    return row?.calendar_seconds ? { seconds: row.calendar_seconds.p85, count: row.pairs } : null
  })

  return { fact, failed, read, usual, least: computed(() => history.value?.min_pairs ?? null) }
}
