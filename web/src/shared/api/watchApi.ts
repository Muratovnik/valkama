/**
 * The owner's cancel of a watch waiting on an item, whoever set it.
 *
 * It answers with the watch as it ended, which no card reads: the card reads its item again after
 * it, and the watch is gone from the record's `watches`. A refusal comes as the planning boundary
 * throws it: `watch_not_found` for a watch that is no longer waiting on the item.
 */

import { write } from '@/shared/api/planningApi.ts'

/** The owner takes back the approval of the script a watch waits on: every watch of it ends. */
export async function revokeWatchScript(input: { id: string; watch_id: string }): Promise<void> {
  await write('/api/planning/work-item/watch/revoke-script', { ...input })
}

export async function cancelWatch(input: { id: string; watch_id: string }): Promise<void> {
  await write('/api/planning/work-item/watch/cancel', { ...input })
}
