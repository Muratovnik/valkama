import { inject, provide, shallowRef } from 'vue'
import type { InjectionKey } from 'vue'

import type { TranscriptTarget } from '@/shared/api/sessionTranscriptApi.ts'

type Open = (target: TranscriptTarget) => void
const AUTHOR: InjectionKey<{ open: Open; label: () => string }> = Symbol('open-session-author')
const OPEN: InjectionKey<Open> = Symbol('open-transcript')
const LOCAL: InjectionKey<() => boolean> = Symbol('transcript-local-scope')

export function provideTranscriptOpening(author: Open, label: () => string) {
  provide(AUTHOR, { open: author, label })
  const target = shallowRef<TranscriptTarget | null>(null)
  provide(OPEN, (next) => {
    target.value = next
  })
  return target
}

export function provideTranscriptScope(local: () => boolean) {
  provide(LOCAL, local)
}

export function useTranscriptOpening() {
  return {
    author: inject(AUTHOR, null),
    open: inject(OPEN, null),
    local: inject(LOCAL, () => true),
  }
}
