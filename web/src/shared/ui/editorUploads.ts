import { computed, inject, onScopeDispose, provide, shallowReactive, watch } from 'vue'
import type { InjectionKey, Ref } from 'vue'

const UPLOADS: InjectionKey<(editor: symbol, pending: boolean) => void> = Symbol('editor-uploads')

/** A form waits for its own editors. A nested reply can own a separate collection. */
export function provideEditorUploads() {
  const active = shallowReactive(new Set<symbol>())
  provide(UPLOADS, (editor, pending) => {
    if (pending) active.add(editor)
    else active.delete(editor)
  })
  return computed(() => active.size > 0)
}

export function trackEditorUploads(pending: Readonly<Ref<boolean>>) {
  const track = inject(UPLOADS, null)
  const editor = Symbol('editor')
  watch(pending, (value) => track?.(editor, value), { flush: 'sync' })
  onScopeDispose(() => track?.(editor, false))
}
