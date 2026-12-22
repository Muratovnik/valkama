/**
 * The last bulk pass over a space: which tasks it changed and what stood there before, so the
 * whole pass can be returned at once, after its window has closed and after a reload.
 *
 * It lives in this browser's storage. The item's history says a label's change and not a
 * priority's, and no event ties one task's change to the others of the same pass. A pass is
 * offered for a day, or until the next one takes its place.
 *
 * A task is noted before its write is sent: a tab closed under the write, or an answer that
 * never came, would otherwise leave a change nobody could return. The revision it was noted at
 * tells a write that never landed.
 */
import { computed } from 'vue'

import { useStorage } from '@vueuse/core'

import {
  changesNothing,
  holdsEdit,
  labelsAfter,
  requestOf,
  returnOf,
} from '@/pages/planning/utils/bulkChange.ts'
import type { FieldEdit } from '@/pages/planning/utils/bulkChange.ts'

import { z } from '@/shared/api/contract.ts'
import { fetchWorkItem, planningRefusal, updateReviewedFields } from '@/shared/api/planningApi.ts'
import { MAX_LABELS } from '@/shared/api/planningModel.ts'
import type { WorkItem } from '@/shared/api/planningModel.ts'
import type { PlanningSpaceRef } from '@/shared/api/platformPlanningRefs.ts'
import { useMinuteClock } from '@/shared/lib/useMinuteClock.ts'

/** How long a pass is offered to be returned. */
const PASS_LIFE_MS = 24 * 60 * 60 * 1000

const passSchema = z.object({
  at: z.number(),
  entries: z.array(
    z.object({
      id: z.string(),
      reference: z.string(),
      revision: z.number(),
      added: z.array(z.string()),
      removed: z.array(z.string()),
      priority: z.object({ from: z.string(), to: z.string() }).nullable(),
    }),
  ),
})
type BulkPass = z.infer<typeof passSchema>
export type PassEntry = BulkPass['entries'][number]

/** Missing, damaged and unreadable storage all mean there is nothing to return. */
function passIn(raw: string): BulkPass | null {
  try {
    const read = passSchema.safeParse(JSON.parse(raw))
    return read.success && read.data.entries.length ? read.data : null
  } catch {
    return null
  }
}

export function useBulkPass(space: () => PlanningSpaceRef) {
  const now = useMinuteClock()
  const stored = useStorage<BulkPass | null>(
    () => `valkama:bulk-pass:1:${JSON.stringify([space().data_scope_id, space().space_key])}`,
    null,
    typeof localStorage === 'undefined' ? undefined : localStorage,
    {
      serializer: { read: passIn, write: (pass) => JSON.stringify(pass) },
      // The write to the task goes out right after this one.
      flush: 'sync',
      shallow: true,
      writeDefaults: false,
      onError() {
        // Storage that refuses the write leaves the pass to this window alone.
      },
    },
  )
  /** This window's own pass has begun, so what it writes joins it rather than replaces it. */
  let begun = false

  const pass = computed(() => {
    const kept = stored.value
    return kept && now.value < kept.at + PASS_LIFE_MS ? kept : null
  })
  const until = computed(() => (pass.value ? pass.value.at + PASS_LIFE_MS : 0))

  /** Note a task about to be changed: the first one begins a new pass in place of the last. */
  function note(entry: PassEntry) {
    const others = begun ? (stored.value?.entries.filter((one) => one.id !== entry.id) ?? []) : []
    begun = true
    stored.value = { at: Date.now(), entries: [...others, entry] }
  }
  /** The task was not changed, or it has been returned. */
  function forget(id: string) {
    const kept = stored.value
    if (!kept) return
    const entries = kept.entries.filter((one) => one.id !== id)
    stored.value = entries.length ? { ...kept, entries } : null
  }
  function drop() {
    stored.value = null
  }

  return { drop, forget, note, pass, until }
}

/**
 * How a task came back: `returned` as it was before the pass, or `kept` in some part, with
 * why: its priority was changed later, returning a label would put it into work, there is no
 * room for the label, or the task is not here any more.
 */
export interface TaskReturn {
  item: WorkItem | null
  kept: 'full' | 'gone' | 'priority' | 'rule' | null
}

/** Times a task that changes under the return is read again before it counts as failed. */
const TRIES = 3

const statusOf = (error: unknown) => (error as { status?: unknown } | null)?.status

/** The task as it stands now, or null where this space has it no more. */
async function readTask(entry: PassEntry, space: PlanningSpaceRef): Promise<WorkItem | null> {
  try {
    const item = await fetchWorkItem(entry.reference, space)
    return item.work_item_id === entry.id ? item : null
  } catch (error) {
    if (statusOf(error) === 404) return null
    throw error
  }
}

/** Send the return of one task; null where the task changed since it was read. */
async function sendReturn(
  item: WorkItem,
  edit: FieldEdit,
  kept: TaskReturn['kept'],
): Promise<TaskReturn | null> {
  try {
    const after = await updateReviewedFields(item.work_item_id, item.revision, requestOf(edit))
    if (!holdsEdit(after, edit)) throw new Error('Unexpected returned work item')
    return { item: after, kept }
  } catch (error) {
    const code = planningRefusal(error)?.code
    if (code === 'field_changes_state') return { item, kept: 'rule' }
    if (code === 'revision_conflict') return null
    throw error
  }
}

/**
 * Take back from one task what the pass set and still stands there. The task is read first,
 * and everything changed since stays: another label, the title, a priority set later. It
 * throws where the outcome is not known, and may then be asked again.
 */
export async function returnTask(entry: PassEntry, space: PlanningSpaceRef): Promise<TaskReturn> {
  for (let tries = 0; tries < TRIES; tries++) {
    const item = await readTask(entry, space)
    if (!item) return { item, kept: 'gone' }
    if (item.revision <= entry.revision) return { item, kept: null }
    const { edit, later } = returnOf(item, entry)
    const kept = later ? 'priority' : null
    if (changesNothing(edit)) return { item, kept }
    if (labelsAfter(item, edit).length > MAX_LABELS) return { item, kept: 'full' }
    const sent = await sendReturn(item, edit, kept)
    if (sent) return sent
  }
  throw new Error('The task keeps changing')
}
