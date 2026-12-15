import { computed, inject, onBeforeUnmount, provide, shallowReactive, watch } from 'vue'
import type { InjectionKey } from 'vue'

interface OverlayScope {
  commands: Set<() => boolean>
  suspended: () => boolean
}

const SCOPE: InjectionKey<OverlayScope> = Symbol('overlay-scope')

/**
 * A teleported dialog belongs to its retained tab. Hiding a tab gives the page
 * back its keyboard without closing the form. A press on that tab’s close
 * button must first bring the form back so it can be finished or cancelled.
 */
export function provideOverlayScope(suspended: () => boolean) {
  const commands = inject(SCOPE, null)?.commands ?? shallowReactive(new Set<() => boolean>())
  provide(SCOPE, { commands, suspended })
  return computed(() => [...commands].some((held) => held()))
}

/** Menus and lists have their own portals. Only a currently open popup watches its tab. */
export function dismissOnSuspension(open: () => boolean, dismiss: () => void) {
  const scope = inject(SCOPE, null)
  if (!scope) return
  watch(
    () => open() && scope.suspended(),
    (hidden) => {
      if (hidden) dismiss()
    },
    { immediate: true },
  )
}

export function useOverlaySuspension(commandOpen: () => boolean) {
  const scope = inject(SCOPE, null)
  if (scope) {
    const held = () => scope.suspended() && commandOpen()
    scope.commands.add(held)
    onBeforeUnmount(() => scope.commands.delete(held))
  }
  return computed(() => scope?.suspended() ?? false)
}
