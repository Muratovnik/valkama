import { computed, onScopeDispose, shallowRef, watch } from 'vue'
import type { Ref } from 'vue'

import { placeLocally } from '@/widgets/work-item-views/utils/boardOrder.ts'
import type { BoardMove, ConfirmedBoardMove } from '@/widgets/work-item-views/utils/boardOrder.ts'

import { stateMovePrompt } from '@/entities/work-item/utils/stateMovePrompt.ts'

import { claimWorkItem, planningRefusal, transitionWorkItem } from '@/shared/api/planningApi.ts'
import type { PlanningReadModel } from '@/shared/api/planningModel.ts'

interface Position {
  itemId: string
  revision: number
  state: string | null
}

interface MoveOptions {
  /** The space as the store last answered it. */
  model: Ref<PlanningReadModel | null>
  /** The store and space owning the visible board, even when two stores use the same key. */
  space: Ref<string>
  /** Which move did not go through and why, in the reader's language. */
  failure: (error: unknown, move: BoardMove) => string
  /**
   * Tell the operator why a move was refused. `take` stands where what it lacks is somebody on
   * the work: it takes the work and makes the move.
   */
  notice: (message: string, take?: () => void) => void
  /** Read the space again; resolves once the read has landed or failed. */
  reload: () => Promise<void>
  requestMove: (move: BoardMove) => void
  /** Which work could not be taken and why. */
  takeFailure: (error: unknown, reference: string) => string
  /** Why no move can be sent from here at all, or null when one can. */
  unwritable: () => string | null
}

/**
 * Moves on the board: sent one at a time, and drawn before they are answered.
 *
 * A move is the state an item goes to; where it stands there the server's
 * order of work says. Each one is sent with the revision the item was read at,
 * so a drop on an item somebody else has moved since is refused with a conflict
 * instead of undoing their move. Two moves of one item in a row — dropped in one
 * column, then in another — would both carry that same read revision, so they
 * go one after another, and the second carries the revision the first one's
 * answer named. A move to the state the item already stands in sends nothing.
 *
 * Until the space is read again the moves are drawn on top of the last read,
 * which is what keeps a dropped tile where it was dropped. A refusal stops the
 * moves still waiting, because they were aimed at a board the server has just
 * said is not the one it holds; the read that follows draws what it does hold.
 */
export function usePlanningMoves(options: MoveOptions) {
  const pending = shallowRef<BoardMove[]>([])
  const confirmed = shallowRef<ConfirmedBoardMove[]>([])
  /** What the store said about an item after a move, until the next read says it. */
  const answered = new Map<string, Position>()
  let queue: Promise<void> = Promise.resolve()
  let refused = false

  // A return to the same address starts a fresh queue. Replies to requests already sent
  // belong to the old board and must not clear, advance or refuse the new queue.
  function reset() {
    pending.value = []
    confirmed.value = []
    answered.clear()
    queue = Promise.resolve()
    refused = false
  }
  watch(options.space, reset, { flush: 'sync' })
  onScopeDispose(reset, true)

  const model = computed(() => {
    const current = options.model.value
    if (current === null || current.workflow === null || pending.value.length === 0) return current
    let items = current.work_items
    for (const move of pending.value) items = placeLocally(items, current.workflow, move)
    return { ...current, work_items: items }
  })

  async function send(move: BoardMove, dropped: Position) {
    if (refused || !pending.value.includes(move)) return
    const refusal = options.unwritable()
    if (refusal !== null) {
      refused = true
      options.notice(refusal)
      return
    }
    // Only our own preceding move can advance the guard. A newer stream frame
    // might belong to another writer and must still conflict with this drop.
    const known = answered.get(move.reference)
    const base =
      known?.itemId === dropped.itemId && known.revision > dropped.revision ? known : dropped
    if (base.state === move.state) return
    try {
      const answer = await transitionWorkItem({
        id: move.reference,
        state: move.state,
        expected_revision: base.revision,
      })
      if (!pending.value.includes(move)) return
      answered.set(move.reference, {
        itemId: dropped.itemId,
        revision: answer.revision,
        state: answer.state?.key ?? null,
      })
    } catch (error) {
      if (!pending.value.includes(move)) return
      refused = true
      const said = options.failure(error, move)
      const untaken = planningRefusal(error)?.guards.includes('executor')
      if (untaken) options.notice(said, () => void take(move))
      else options.notice(said)
    }
  }

  /** Taking the work starts it, which is the move most often asked for; another is made after it. */
  async function take(move: BoardMove) {
    const space = options.space.value
    try {
      await claimWorkItem({ id: move.reference })
    } catch (error) {
      options.notice(options.takeFailure(error, move.reference))
      return
    }
    if (options.space.value !== space) return
    await options.reload()
    const taken = options.model.value?.work_items.find((item) => item.reference === move.reference)
    if (options.space.value === space && taken?.state?.key !== move.state) place(move)
  }

  /** Publish only after the overlay clears; another queued move can change the visible order. */
  function confirmRead() {
    const read = options.model.value?.work_items ?? []
    confirmed.value = read.flatMap((item) => {
      const answer = answered.get(item.reference)
      const state = item.state?.key
      return state &&
        answer?.itemId === item.work_item_id &&
        answer.state === state &&
        item.revision >= answer.revision
        ? [{ reference: item.reference, itemId: item.work_item_id, state }]
        : []
    })
    answered.clear()
  }

  /** Draw a move now and send it after the ones already waiting. */
  function place(placement: BoardMove) {
    const refusal = options.unwritable()
    if (refusal !== null) {
      options.notice(refusal)
      return
    }
    const item = options.model.value?.work_items.find(
      (candidate) => candidate.reference === placement.reference,
    )
    if (item === undefined) return
    const move = { ...placement }
    const current = model.value
    const visible = current?.work_items.find((entry) => entry.reference === move.reference)
    const target = current?.workflow?.states.find((state) => state.key === move.state)
    if (
      visible?.state?.key !== target?.key &&
      stateMovePrompt(visible?.state?.category, target?.category)
    ) {
      options.requestMove(move)
      return
    }
    const dropped = {
      itemId: item.work_item_id,
      revision: item.revision,
      state: item.state?.key ?? null,
    }
    pending.value = [...pending.value, move]
    queue = queue
      .then(() => send(move, dropped))
      .then(async () => {
        if (pending.value.at(-1) !== move) return
        // The last move answered: one read replaces every move drawn so far.
        // A move made while that read was in flight is still drawn and sent.
        await options.reload()
        const at = pending.value.indexOf(move)
        if (at === -1) return
        pending.value = pending.value.slice(at + 1)
        refused = false
        if (pending.value.length === 0) confirmRead()
      })
  }

  return { confirmed, model, place }
}
