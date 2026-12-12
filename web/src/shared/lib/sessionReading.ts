import { inject, provide, shallowRef } from 'vue'
import type { InjectionKey, Ref } from 'vue'

import type { SessionTurn } from '@/shared/api/liveFrameModel.ts'
import type { TranscriptTarget } from '@/shared/api/sessionTranscriptApi.ts'

type Open = (target: TranscriptTarget) => void
const AUTHOR: InjectionKey<{ open: Open; label: () => string }> = Symbol('open-session-author')
type Turn = (session: string) => SessionTurn | undefined
const OPEN: InjectionKey<{
  open: Open
  target: Readonly<Ref<TranscriptTarget | null>>
  turn?: Turn
}> = Symbol('open-transcript')
const LOCAL: InjectionKey<() => boolean> = Symbol('transcript-local-scope')

export function provideTranscriptOpening(author: Open, label: () => string, turn?: Turn) {
  provide(AUTHOR, { open: author, label })
  const target = shallowRef<TranscriptTarget | null>(null)
  provide(OPEN, {
    target,
    turn,
    open(next) {
      target.value = next
    },
  })
  return target
}

export function provideTranscriptScope(local: () => boolean) {
  provide(LOCAL, local)
}

export function useTranscriptOpening() {
  const reader = inject(OPEN, null)
  const local = inject(LOCAL, () => true)
  return {
    author: inject(AUTHOR, null),
    open: reader?.open,
    target: reader?.target,
    local,
    available: (session: string, client?: string | null) =>
      Boolean(reader && local() && session && client !== 'other'),
    turn: (session: string) => (local() ? reader?.turn?.(session) : undefined),
  }
}
