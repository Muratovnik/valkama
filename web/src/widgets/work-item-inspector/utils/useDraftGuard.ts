/**
 * Unsaved work in an open item, and the one place that asks before it is lost.
 *
 * Description edits and an unsent comment live in their own sections, several
 * components below the drawer that closes. Closing used to unmount them without
 * a word, so a paragraph typed and not yet saved was gone. Each section names its
 * draft here, and every way out of the item asks this registry first:
 *
 * - the departures the inspector owns — close, Escape, the back step, a related
 *   item — through `leave`;
 * - every other one — browser Back and Forward, global search, any route the shell writes — through
 *   the router's leave check, which asks the same question in the same place;
 * - reload and closing the tab through `beforeunload`, the one departure a page
 *   cannot word, registered only while there is a draft to lose.
 */
import { computed, inject, onBeforeUnmount, provide, reactive, ref, watch } from 'vue'
import type { InjectionKey } from 'vue'

import { useEventListener, useTimeoutFn } from '@vueuse/core'

import { registerLeaveCheck } from '@/shared/lib/leaveGuard.ts'
import { placeFocus } from '@/shared/lib/scriptedFocus.ts'

const DRAFT_KINDS = [
  'description',
  'conditions',
  'comment',
  'reply',
  'outcome',
  'answer',
  'executorQuestion',
  'relatedCreation',
  'relatedLink',
] as const
export type DraftKind = (typeof DRAFT_KINDS)[number]

interface Recovery {
  forget: () => void
  save: () => boolean
}

interface DraftSource {
  kind: DraftKind
  recovery?: Recovery
  dirty: () => boolean
}

interface DraftRegistry {
  register: (id: symbol, source: DraftSource) => void
  unregister: (id: symbol) => void
}

const RETAINED: InjectionKey<boolean> = Symbol('retained-card')

/** A workspace tab survives route changes. It still asks on close and page unload. */
export function provideRetainedCard() {
  provide(RETAINED, true)
}

const DRAFTS: InjectionKey<DraftRegistry> = Symbol('inspector-drafts')

/**
 * The provider side: which drafts would be lost right now, in a stable order,
 * and the question asked before they are.
 */
export function provideDraftGuard() {
  const sources = reactive(new Map<symbol, DraftSource>())
  provide(DRAFTS, {
    register: (id, source) => sources.set(id, source),
    unregister: (id) => sources.delete(id),
  })
  const unsaved = computed(() =>
    DRAFT_KINDS.filter((kind) =>
      [...sources.values()].some((source) => source.kind === kind && source.dirty()),
    ),
  )

  /** True while the question stands under the bar. */
  const asking = ref(false)
  let answer: ((discard: boolean) => void) | null = null

  /**
   * Ask once; a second departure while the first is asked replaces it, and the
   * first is answered "keep", so a navigation waiting on it is refused.
   */
  function ask(): Promise<boolean> {
    answer?.(false)
    asking.value = true
    return new Promise((resolve) => {
      answer = (discard) => {
        answer = null
        asking.value = false
        resolve(discard)
      }
    })
  }

  const stay = () => answer?.(false)
  /** The field last written in, which a reader who goes back to writing is put in again. */
  let edited: EventTarget | null = null
  const wrote = (event: Event) => {
    edited = event.target
  }
  /** Stay by the reader's word: what asked was a button that closes, and they go on writing. */
  function keep() {
    stay()
    if (edited instanceof HTMLElement && edited.isConnected) placeFocus(edited)
  }
  const storageError = ref(false)
  const changed = computed(() => [...sources.values()].filter((source) => source.dirty()))
  const recoverable = computed(
    () => changed.value.length > 0 && changed.value.every((s) => s.recovery),
  )
  function discard() {
    for (const source of changed.value) source.recovery?.forget()
    answer?.(true)
  }
  function stash() {
    if (!recoverable.value) return
    storageError.value = !changed.value.every((source) => source.recovery?.save())
    if (!storageError.value) answer?.(true)
  }
  function saveOnReload() {
    for (const source of changed.value) source.recovery?.save()
  }
  function holdUnload(event: BeforeUnloadEvent) {
    event.preventDefault()
    // Chromium before 119 asks only when this is set.
    event.returnValue = ''
    // A reload can unmount the editor before pagehide. Capture
    // the text while the source still exists. Keep pagehide for departures without a prompt.
    saveOnReload()
  }
  watch(asking, () => {
    storageError.value = false
  })
  useEventListener(window, 'pagehide', saveOnReload)

  /**
   * A discard the operator already answered, for the navigation it starts. The
   * inspector's own departures become a route change, and the router must not
   * ask about drafts the operator has just chosen to drop. It lasts until that
   * navigation has consulted it, and no longer than the current task.
   */
  let released = false
  const release = useTimeoutFn(
    () => {
      released = false
    },
    0,
    { immediate: false },
  )

  /** Leave by the inspector's own hand, asking first when that drops a draft. */
  async function leave(action: () => void) {
    if (unsaved.value.length) {
      if (!(await ask())) return
      released = true
      release.start()
    }
    action()
  }

  const retained = inject(RETAINED, false)
  const unregister = registerLeaveCheck(() => {
    if (retained) return true
    if (released) {
      released = false
      return true
    }
    return unsaved.value.length ? ask() : true
  })

  const dirty = computed(() => unsaved.value.length > 0)
  useEventListener(() => (dirty.value ? window : null), 'beforeunload', holdUnload)

  onBeforeUnmount(() => {
    unregister()
    stay()
  })

  // Opening a different task replaces a modal editor, but a tab remains mounted.
  const follow = (action: () => void) => (retained ? action() : leave(action))
  return {
    asking,
    discard,
    keep,
    wrote,
    leave,
    follow,
    unsaved,
    stash,
    recoverable,
    storageError,
  }
}

/** A section's side: it says what its draft is and when it differs from what is saved. */
export function useDraftSource(kind: DraftKind, dirty: () => boolean, recovery?: Recovery) {
  const registry = inject(DRAFTS, null)
  if (registry === null) return
  const id = Symbol(kind)
  registry.register(id, { kind, dirty, recovery })
  onBeforeUnmount(() => registry.unregister(id))
}
