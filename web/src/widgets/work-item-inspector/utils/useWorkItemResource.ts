import { computed, onBeforeUnmount, ref } from 'vue'
import type { Ref } from 'vue'

import { fetchWorkItem } from '@/shared/api/planningApi.ts'
import type { WorkItem } from '@/shared/api/planningModel.ts'
import { planningSpaceRef } from '@/shared/api/platformPlanningRefs.ts'
import { uiReady } from '@/shared/api/platformUiState.ts'
import {
  beginResource,
  cancelResource,
  createResource,
  rejectResource,
  resolveResource,
} from '@/shared/api/resourceState.ts'
import type { ResourceState } from '@/shared/api/resourceState.ts'
import { resourceUiState } from '@/shared/api/resourceUiState.ts'
import type { Observed } from '@/shared/api/resourceUiState.ts'
import { typedFailure } from '@/shared/api/typedFailure.ts'
import type { TypedFailure } from '@/shared/api/typedFailure.ts'
import { createLastReads } from '@/shared/lib/lastReads.ts'
import type { PlanningSpaceEntityRef } from '@/shared/types/reference.ts'

/** The records read last, so a card opened again or gone on to stands at once. */
const reads = createLastReads<Observed<WorkItem>>()

/**
 * One inspector record, keyed so refreshes retain only the same work item.
 *
 * A record the service says is not there is `missing`, not a failed read: there
 * is nothing to retry and nothing to show. That holds for a refresh too — an
 * item deleted while its card is open drops the last answer rather than keeping
 * a card for a record that no longer exists, whose writes would all be refused.
 *
 * A record read before is shown at once from that answer and read again under it, and `ahead`
 * reads one the reader is likely to go on to, so that the next card takes this one's place
 * without an empty frame between them.
 */
export function useWorkItemResource(
  reference: () => string,
  target: () => { project: string; resource: PlanningSpaceEntityRef },
  failureReason: (failure: TypedFailure) => string,
  /** What the record waits for before it is shown, so that the two arrive together. */
  alongside?: (record: WorkItem) => Promise<void>,
) {
  const keyOf = (current: string) => {
    const scope = target()
    return JSON.stringify([scope.project, scope.resource.resource_id, current])
  }
  const opened = keyOf(reference())
  const resource = ref(createResource(reads.last(opened), opened)) as Ref<
    ResourceState<Observed<WorkItem>>
  >
  const state = computed(() => resourceUiState(resource.value, { failureReason }))
  const missing = computed(() => resource.value.failure?.code === 'not_found')
  const item = computed(() =>
    !missing.value && 'payload' in state.value ? state.value.payload : null,
  )
  const retryable = computed(() => resource.value.failure?.retryable ?? false)
  /** Nothing has answered yet: the first read, or a retry after a failed one. */
  const pending = computed(() => state.value.status === 'loading')

  async function read(current: string): Promise<WorkItem> {
    const space = planningSpaceRef(target().resource)
    if (space === undefined) throw new Error('Exact Planning space is required')
    return await fetchWorkItem(current, space)
  }
  const observed = (record: WorkItem): Observed<WorkItem> => ({
    at: new Date().toISOString(),
    state: uiReady(record),
  })

  /** Reads a card before it is asked for; one already held, or not read, waits for its turn. */
  async function ahead(next: string) {
    const key = keyOf(next)
    if (reads.last(key)) return
    try {
      reads.keep(key, observed(await read(next)))
    } catch {
      // The card itself says why when it is opened.
    }
  }

  async function load() {
    const current = reference()
    const key = keyOf(current)
    resource.value = beginResource(resource.value, key)
    const generation = resource.value.generation
    try {
      const record = await read(current)
      await alongside?.(record)
      const answer = observed(record)
      reads.keep(key, answer)
      resource.value = resolveResource(resource.value, generation, key, answer)
    } catch (error) {
      const failure = typedFailure(error, 'work_item_request_failed')
      if (failure.code === 'not_found') reads.forget(key)
      resource.value = rejectResource(resource.value, generation, key, failure)
    }
  }

  onBeforeUnmount(() => {
    resource.value = cancelResource(resource.value)
  })
  return { ahead, item, load, missing, pending, retryable, state }
}
