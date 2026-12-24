import { inject, provide } from 'vue'
import type { InjectionKey } from 'vue'

import type { SessionTurn } from '@/shared/api/liveFrameModel.ts'
import type { TranscriptTarget } from '@/shared/api/sessionTranscriptApi.ts'
import type { ReferencePreview } from '@/shared/lib/referenceLinks.ts'
import { SESSION_SCOPE } from '@/shared/lib/sessionNames.ts'

/** The opener's name for it, which never changes which conversation is read. */
export type TranscriptSelection = TranscriptTarget & { sessionTitle?: string }
type Turn = (session: string) => SessionTurn | undefined
/** Says whether the conversation was opened. */
type Follow = (selection: TranscriptSelection, source?: string) => boolean
const FOLLOWED: InjectionKey<() => void> = Symbol('transcript-followed')
export const onTranscriptFollowed = (callback: () => void) => provide(FOLLOWED, callback)
const SOURCE: InjectionKey<string> = Symbol('transcript-source')
export const provideTranscriptSource = (key: string) => provide(SOURCE, key)
type Preview = (target: TranscriptSelection) => ReferencePreview
interface Opening {
  open: Follow
  preview?: Preview
  turn?: Turn
}
const OPEN: InjectionKey<Opening> = Symbol('open-transcript')

export const provideTranscriptOpening = (opening: Opening) => provide(OPEN, opening)

export const provideTranscriptScope = (local: () => boolean) => provide(SESSION_SCOPE, local)

export function useTranscriptOpening() {
  const reader = inject(OPEN, null)
  const followed = inject(FOLLOWED, null)
  const source = inject(SOURCE, undefined)
  const local = inject(SESSION_SCOPE, () => true)
  function open(next: TranscriptSelection) {
    if (reader?.open(next, source)) followed?.()
  }
  return {
    open: reader ? open : undefined,
    preview: reader?.preview,
    local,
    available: (session: string, client?: string | null) =>
      Boolean(reader && local() && session && client !== 'other'),
    turn: (session: string) => (local() ? reader?.turn?.(session) : undefined),
  }
}
