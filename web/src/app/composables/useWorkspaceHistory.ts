/**
 * Which tab each step of the browser's history shows.
 *
 * A conversation has no address: its session may stand neither in the URL nor in the page's
 * title. So its step repeats the address it was opened over and carries an internal mark in the
 * entry's own state: the tab's number in this window's list, which says nothing outside it. Every
 * step carries one, a section's too, so Back, Forward and a refresh find the same tab.
 */
import { onScopeDispose, ref } from 'vue'
import type { Ref } from 'vue'
import { START_LOCATION } from 'vue-router'

import { router } from '@/app/router.ts'

const MARK = 'workspaceTab'
const held = (name: string) => (window.history.state as Record<string, unknown> | null)?.[name]

function marked(): string | null {
  const mark = held(MARK)
  return typeof mark === 'string' ? mark : null
}
function put(mark: string) {
  window.history.replaceState({ ...window.history.state, [MARK]: mark }, '')
}
/** The router numbers the steps, so a step taken back or forward changes the number. */
const position = () => held('position')

export interface WorkspaceHistory {
  /** Goes up as Back or Forward reaches a step, whose tab may differ while its address does not. */
  returns: Readonly<Ref<number>>
  /** The tab is on show because the address asked for it: say so on the step already made. */
  note: (mark: string) => void
  /** The mark of a step reached by Back, Forward or a refresh, once; null after any other move. */
  reached: () => string | null
  /** The tab was chosen with no move of the address: a step of its own. */
  step: (mark: string) => void
}

/** `repeat` takes the present address again, as a new step with that state or else in place. */
export function useWorkspaceHistory(
  repeat: (state?: Record<string, string>) => void,
): WorkspaceHistory {
  const returns = ref(0)
  let at = position()
  // The page itself is reached too: a refresh and a restored window keep the entry's state.
  let arrived = marked() !== null
  // An address asked for again makes no entry, so the step in hand still names another tab.
  let moved = true
  let shown = ''
  let asked: string | null = null

  function push(mark: string) {
    asked = mark
    repeat({ [MARK]: mark })
  }

  onScopeDispose(
    router.afterEach((to, from, failure) => {
      if (failure) return
      const last = at
      at = position()
      if (from === START_LOCATION) return
      const mark = marked()
      moved = mark === null || mark !== asked
      asked = null
      // A move to another step which carries a mark this list did not just put there.
      arrived = at !== last && mark !== null && moved
      if (arrived) returns.value += 1
      // A reader opened over the workspace makes a step of its own above the same tab.
      else if (mark === null && to.fullPath === from.fullPath && shown) put(shown)
    }),
  )

  return {
    returns,
    reached() {
      const mark = arrived ? marked() : null
      arrived = false
      return mark
    },
    note(mark) {
      const last = marked()
      if (last !== mark) {
        if (moved || last === null) put(mark)
        else push(mark)
      }
      moved = false
      shown = mark
    },
    step(mark) {
      if (marked() === mark) repeat()
      else push(mark)
      shown = mark
    },
  }
}
