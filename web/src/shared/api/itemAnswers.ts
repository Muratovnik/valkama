import { createEventHook } from '@vueuse/core'

import type { WorkItem } from '@/shared/api/planningModel.ts'

/** What the store last said of one item, sooner than the space that holds it is read again. */
type ItemAnswer =
  | { record: WorkItem }
  | {
      /** When a triage review marked it, which moves no revision. */
      seenAt: string
      workItemId: string
    }

const answers = createEventHook<ItemAnswer>()

/** An exact read of an item, a move or a mark tells its answer here, whichever surface asked. */
export function tellItemAnswer(answer: ItemAnswer) {
  void answers.trigger(answer)
}

/** Hears the answers until the scope that listens ends. */
export const onItemAnswer = answers.on
