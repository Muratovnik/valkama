import { onScopeDispose, watch } from 'vue'

import { checklistWith } from '@/features/discussion-thread/utils/stepPoints.ts'

import { replyInThread, setWorkItemChecklist } from '@/shared/api/planningApi.ts'
import type { WorkItem } from '@/shared/api/planningModel.ts'
import { usePlanningIntent } from '@/shared/lib/usePlanningIntent.ts'

type Submit = (operation: () => Promise<unknown>, accepted?: () => void) => Promise<boolean>

export type ThreadParent = { reply_to: number } | { reply_to_request: string }

/**
 * A thread receives replies and can supply points for the item's checklist.
 *
 * `submit` is the host's: it owns whether a write is under way, why the last one failed
 * and what follows one that went through, and answers, once the wait has ended, whether it
 * did.
 */
export function useThreadWrites(identity: () => string, submit: Submit) {
  const replyIntent = usePlanningIntent(identity, replyInThread)
  let generation = 0
  function discard() {
    generation++
  }
  watch(identity, discard, { flush: 'sync' })
  onScopeDispose(discard)

  /**
   * `words` is the reply's text and the tasks it tells in `mentions`, when it tells any;
   * `accepted` hears the id of the reply just written.
   */
  function reply(
    key: string,
    words: ThreadParent & { body: string; mentions?: string[] },
    accepted: (commentId: number) => void,
  ) {
    return submit(async () => {
      const here = generation
      const answer = await replyIntent.submit({ id: identity(), ...words }, key)
      if (here !== generation) return
      accepted(answer.comment_id)
    })
  }

  /** The item's steps as they stand, then the points; its revision refuses a list changed since. */
  const addSteps = (
    card: () => Pick<WorkItem, 'checklist' | 'revision'>,
    points: string[],
    accepted: () => void,
  ) =>
    submit(() => {
      const { checklist, revision } = card()
      return setWorkItemChecklist({
        id: identity(),
        items: checklistWith(checklist, points),
        expected_revision: revision,
      })
    }, accepted)

  return { addSteps, reply, replyIntent }
}
