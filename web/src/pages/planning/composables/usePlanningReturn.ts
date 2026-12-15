import { computed, nextTick, shallowRef, watch } from 'vue'

import { chainTarget } from '@/pages/planning/composables/usePlanningChainScope.ts'
import type { PlanningViewMode } from '@/pages/planning/PlanningWorkspace.vue'

import { grantFocus } from '@/shared/lib/focusRight.ts'
import type { FocusRight } from '@/shared/lib/focusRight.ts'
import { ownsWorkspaceKeys } from '@/shared/lib/workspaceKeys.ts'

type State = Record<string, string | number | boolean>

interface Source<Field> {
  field: Field
  filtered: boolean
  place: string
  state: State
  view: PlanningViewMode
  project?: string
}

interface ReturnOptions<Field> {
  focusField: () => void
  read: () => Source<Field>
  ready: () => boolean
  restore: (state: State) => void
  workspace: () => HTMLElement | null
}

/**
 * One local return, only when an existing view gives way to a chain graph.
 * A direct link has no prior view. Leaving the chain normally keeps the graph.
 * Retain the original field while hidden so its lanes, open groups and scroll
 * positions do not start over or shrink to just the members of the chain.
 */
export function usePlanningReturn<Field>(options: ReturnOptions<Field>) {
  const { read, ready, restore, workspace, focusField } = options
  const current = computed(read)
  const source = shallowRef<Source<Field> | null>(null)
  const landing = shallowRef<{
    from: Source<Field>
    right: FocusRight
    target: HTMLElement | null
  } | null>(null)
  let focus: HTMLElement | null = null
  let returning: FocusRight | undefined

  function rememberFocus(event: FocusEvent) {
    if (!source.value && event.target instanceof HTMLElement) {
      landing.value?.right.spend()
      focus = event.target
    }
  }

  watch(current, (next, prior) => {
    if (next.place !== prior.place || next.project !== prior.project) {
      focus = null
      landing.value = null
      source.value = null
      returning = undefined
      return
    }
    if (next.view === 'graph' && chainTarget(next.state).status === 'chain') {
      landing.value = null
      if (prior.view !== 'graph' || chainTarget(prior.state).status === 'none') source.value = prior
      return
    }
    if (landing.value && landing.value.from.view !== next.view) landing.value = null
    const held = source.value
    source.value = null
    if (held && returning && held.view === next.view)
      landing.value = { from: held, target: focus, right: returning }
    returning = undefined
  })

  // A return can finish while the panel is still holding a visible wait.
  watch([landing, ready], async ([request, available]) => {
    if (!request || !available) return
    // The retained child's v-show and inert attributes must finish updating before focus.
    await nextTick()
    if (request !== landing.value || !ready()) return
    landing.value = null
    const root = workspace()
    if (!root || !ownsWorkspaceKeys(root)) return
    const { target, right } = request
    right.take(() => {
      if (target && root.contains(target)) target.focus({ preventScroll: true })
      if (!target || document.activeElement !== target) focusField()
    })
  })

  function returnToSource() {
    if (!source.value) return
    returning = grantFocus()
    restore(source.value.state)
  }

  // Restoring a tree after viewing its discoveries can read that tree again.
  // Keep the inert field mounted through that read, then show the current rows.
  const retained = computed(() => source.value ?? (ready() ? null : landing.value?.from))
  const field = computed(() => retained.value?.field ?? current.value.field)
  const retainedView = computed(() => retained.value?.view)
  return { field, retainedView, source, rememberFocus, returnToSource }
}
