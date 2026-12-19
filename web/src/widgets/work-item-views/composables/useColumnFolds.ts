/**
 * Which of a board's columns stand folded to a strip, per planning space.
 *
 * Every column folds. Deferred starts folded unless a filter finds work there.
 * The reader's choices take precedence, even while filtering.
 */
import type { WorkflowState } from '@/shared/api/planningModel.ts'
import { useFoldChoices } from '@/shared/lib/useFoldChoices.ts'

const STORAGE_KEY = 'valkama-board-columns'

const deferred = (state: WorkflowState) => state.category === 'deferred'

export function useColumnFolds(input: {
  /** A queue or search filter narrows the board. */
  filtered: () => boolean
  /** How many tiles the column of a state draws. */
  holds: (state: WorkflowState) => number
  space: () => string
}) {
  const { choices, choose } = useFoldChoices(STORAGE_KEY, input.space)

  function folded(state: WorkflowState): boolean {
    return (
      choices.value[state.state_id] ??
      (deferred(state) && (!input.filtered() || input.holds(state) === 0))
    )
  }

  function toggle(state: WorkflowState) {
    const defaultFold = deferred(state) && input.filtered() ? undefined : deferred(state)
    choose(state.state_id, !folded(state), defaultFold)
  }

  return { folded, toggle }
}
