import { inject, provide, shallowRef } from 'vue'
import type { InjectionKey, Ref } from 'vue'

import type { SessionTurn } from '@/shared/api/liveFrameModel.ts'
import type { TranscriptTarget } from '@/shared/api/sessionTranscriptApi.ts'
import { sessionStart } from '@/shared/lib/actor.ts'

/** Only the reader needs the card's disambiguation. Requests still use the full target. */
/** Display hints from the opener. Neither changes which conversation is read. */
export type TranscriptSelection = TranscriptTarget & {
  sessionLabel?: string
  sessionTitle?: string
}
type SessionLabel = (session: string) => string
const LABEL: InjectionKey<SessionLabel> = Symbol('session-label')
export const useSessionLabel = () => inject(LABEL, null)
type Open = (target: TranscriptTarget, source?: string, preview?: boolean) => void
const AUTHOR: InjectionKey<{ open: Open; preview?: Open; label: () => string }> =
  Symbol('open-session-author')
type Turn = (session: string) => SessionTurn | undefined
type Follow = (selection: TranscriptSelection, source?: string) => boolean
const FOLLOWED: InjectionKey<() => void> = Symbol('transcript-followed')
export const onTranscriptFollowed = (callback: () => void) => provide(FOLLOWED, callback)
const SOURCE: InjectionKey<string> = Symbol('transcript-source')
export const provideTranscriptSource = (key: string) => provide(SOURCE, key)
const OPEN: InjectionKey<{
  open: Follow
  target: Readonly<Ref<TranscriptSelection | null>>
  turn?: Turn
}> = Symbol('open-transcript')
const LOCAL: InjectionKey<() => boolean> = Symbol('transcript-local-scope')

export function provideTranscriptOpening(
  author: Open,
  label: () => string,
  turn?: Turn,
  follow?: Follow,
) {
  provide(AUTHOR, { open: author, label, preview: (actor) => author(actor, undefined, true) })
  const target = shallowRef<TranscriptSelection | null>(null)
  provide(OPEN, {
    target,
    turn,
    open(next, source) {
      if (follow?.(next, source)) return true
      target.value = next
      return false
    },
  })
  return target
}

export function provideTranscriptScope(local: () => boolean, label?: SessionLabel) {
  provide(LOCAL, local)
  if (label) provide(LABEL, label)
}

export function useTranscriptOpening() {
  const reader = inject(OPEN, null)
  const followed = inject(FOLLOWED, null)
  const author = inject(AUTHOR, null)
  const source = inject(SOURCE, undefined)
  const local = inject(LOCAL, () => true)
  const label = useSessionLabel()
  function open(next: TranscriptSelection) {
    const sessionLabel = label?.(next.session_id)
    const opened = reader?.open(
      sessionLabel && sessionLabel !== sessionStart(next.session_id)
        ? { ...next, sessionLabel }
        : next,
      source,
    )
    if (opened) followed?.()
  }
  return {
    author: author && {
      ...author,
      open: (target: TranscriptTarget) =>
        source ? author.open(target, source) : author.open(target),
    },
    open: reader ? open : undefined,
    target: reader?.target,
    local,
    available: (session: string, client?: string | null) =>
      Boolean(reader && local() && session && client !== 'other'),
    turn: (session: string) => (local() ? reader?.turn?.(session) : undefined),
  }
}
