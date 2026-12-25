/**
 * The one message the shell shows at the window's corner, and what can be done
 * about it.
 *
 * It was a bare string that nothing ever cleared: «Data refreshed» from the
 * morning stayed there all day, and a notice that needed an answer had no way
 * to offer one. Each writer now says which kind it has. What was done goes by
 * itself (`useNoticeCountdown`); a refusal and a notice with an action stay until
 * the operator puts them away or takes the action.
 *
 * One stands at a time, and the next takes its place. A way back is not lost to it: the notice
 * that carries one waits under the newer and stands again once that one has gone. Two links taken
 * off a card one after the other used to leave a way back for the second alone. Putting a way
 * back away says that what went may stay gone, the older ones with it.
 */

import { shallowRef } from 'vue'

import type { NoticeAction, NoticeKind } from '@/shared/lib/notice.ts'

export interface ShellNotice {
  kind: NoticeKind
  message: string
  action?: NoticeAction
}

/** Whether the notice's action takes back what it says was done. */
export const undoes = (notice: ShellNotice | null) =>
  notice?.kind === 'done' && notice.action !== undefined

export function useShellNotice() {
  const current = shallowRef<ShellNotice | null>(null)
  /** The ways back that newer notices stand over, the latest last. */
  let under: ShellNotice[] = []

  function say(message: string, kind: NoticeKind, action?: NoticeAction) {
    if (current.value && undoes(current.value)) under.push(current.value)
    current.value = { kind, message, ...(action ? { action } : {}) }
  }

  function dismiss() {
    if (undoes(current.value)) under = []
    current.value = under.pop() ?? null
  }

  /** Take the notice's action; the notice has been answered, so it goes. */
  function act() {
    const action = current.value?.action
    current.value = under.pop() ?? null
    action?.run()
  }

  return { act, current, dismiss, say }
}
