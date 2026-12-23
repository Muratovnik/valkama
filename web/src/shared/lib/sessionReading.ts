import { inject, provide, shallowRef } from 'vue'
import type { InjectionKey, Ref } from 'vue'

import type { SessionTurn } from '@/shared/api/liveFrameModel.ts'
import type { TranscriptTarget } from '@/shared/api/sessionTranscriptApi.ts'
import type { ReferencePreview } from '@/shared/lib/referenceLinks.ts'
import { SESSION_SCOPE } from '@/shared/lib/sessionNames.ts'

/** The opener's name for it, which never changes which conversation is read. */
export type TranscriptSelection = TranscriptTarget & { sessionTitle?: string }
type Open = (target: TranscriptTarget, source?: string, preview?: boolean) => void
const AUTHOR: InjectionKey<{ open: Open; preview?: Open; label: () => string }> =
  Symbol('open-session-author')
type Turn = (session: string) => SessionTurn | undefined
type Follow = (selection: TranscriptSelection, source?: string) => boolean
const FOLLOWED: InjectionKey<() => void> = Symbol('transcript-followed')
export const onTranscriptFollowed = (callback: () => void) => provide(FOLLOWED, callback)
const SOURCE: InjectionKey<string> = Symbol('transcript-source')
export const provideTranscriptSource = (key: string) => provide(SOURCE, key)
type Preview = (target: TranscriptSelection) => ReferencePreview
const OPEN: InjectionKey<{
  open: Follow
  target: Readonly<Ref<TranscriptSelection | null>>
  preview?: Preview
  turn?: Turn
}> = Symbol('open-transcript')

export function provideTranscriptOpening(
  author: Open,
  label: () => string,
  turn?: Turn,
  { follow, preview }: { follow?: Follow; preview?: Preview } = {},
) {
  provide(AUTHOR, { open: author, label, preview: (actor) => author(actor, undefined, true) })
  const target = shallowRef<TranscriptSelection | null>(null)
  provide(OPEN, {
    target,
    turn,
    preview,
    open(next, source) {
      if (follow?.(next, source)) return true
      target.value = next
      return false
    },
  })
  return target
}

export const provideTranscriptScope = (local: () => boolean) => provide(SESSION_SCOPE, local)

export function useTranscriptOpening() {
  const reader = inject(OPEN, null)
  const followed = inject(FOLLOWED, null)
  const author = inject(AUTHOR, null)
  const source = inject(SOURCE, undefined)
  const local = inject(SESSION_SCOPE, () => true)
  function open(next: TranscriptSelection) {
    if (reader?.open(next, source)) followed?.()
  }
  return {
    author: author && {
      ...author,
      open: (target: TranscriptTarget) =>
        source ? author.open(target, source) : author.open(target),
    },
    open: reader ? open : undefined,
    preview: reader?.preview,
    target: reader?.target,
    local,
    available: (session: string, client?: string | null) =>
      Boolean(reader && local() && session && client !== 'other'),
    turn: (session: string) => (local() ? reader?.turn?.(session) : undefined),
  }
}
