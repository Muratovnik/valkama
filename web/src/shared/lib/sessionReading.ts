import { inject, provide, shallowRef } from 'vue'
import type { InjectionKey, Ref } from 'vue'

import type { TranscriptTarget } from '@/shared/api/sessionTranscriptApi.ts'

type Open = (target: TranscriptTarget) => void
const AUTHOR: InjectionKey<{ open: Open; label: () => string }> = Symbol('open-session-author')
const OPEN: InjectionKey<{ open: Open; target: Readonly<Ref<TranscriptTarget | null>> }> =
  Symbol('open-transcript')
const LOCAL: InjectionKey<() => boolean> = Symbol('transcript-local-scope')

export function provideTranscriptOpening(author: Open, label: () => string) {
  provide(AUTHOR, { open: author, label })
  const target = shallowRef<TranscriptTarget | null>(null)
  provide(OPEN, {
    target,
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
  return {
    author: inject(AUTHOR, null),
    open: reader?.open,
    target: reader?.target,
    local: inject(LOCAL, () => true),
  }
}
