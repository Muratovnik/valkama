import { nextTick, watch } from 'vue'
import type { Ref } from 'vue'

import { useEventListener } from '@vueuse/core'

import { focusOnNothing } from '@/shared/lib/focusRight.ts'
import { placeFocus } from '@/shared/lib/scriptedFocus.ts'
import { usePaneWalk } from '@/shared/ui/overlayPanes.ts'
import { overlayTop } from '@/shared/ui/overlayStack.ts'

type Tab = { key: string; kind: string; openings?: number }
type Return = { fold: HTMLElement | null; trigger: HTMLElement }
type Input = {
  compact: Readonly<Ref<boolean>>
  headers: Readonly<Ref<HTMLElement[]>>
  otherSelections: Readonly<Ref<string[]>>
  props: { active: string; tabs: readonly Tab[] }
  selected: Readonly<Ref<Tab | undefined>>
  workspace: Readonly<Ref<HTMLElement | null>>
  focusSelected: () => void
}

function beforeRender(root: HTMLElement | null) {
  const focused = document.activeElement
  const origin = focused?.closest<HTMLElement>('[data-workspace-panel]')
  const inside = Boolean(focused && root?.contains(focused))
  const inStrip = Boolean(focused?.closest('[data-workspace-tabs]'))
  return { focused, origin, inside, inStrip }
}
type Start = ReturnType<typeof beforeRender>

// A live row can disappear during the read. Keep its controlling fold as a
// second destination so the keyboard can still continue from that list.
function opener(trigger: HTMLElement): Return {
  const list = trigger.closest('[data-nav-activity]')
  const fold = list?.id
    ? document.querySelector<HTMLElement>(`[aria-controls="${CSS.escape(list.id)}"]`)
    : null
  return { trigger, fold }
}

function returnOutside({ trigger, fold }: Return) {
  const destination = trigger.isConnected && trigger.checkVisibility() ? trigger : fold
  if (!destination?.isConnected) return false
  placeFocus(destination, { preventScroll: true })
  return document.activeElement === destination
}

function enterReader(panel: Element, { focused }: Start) {
  const fromDialog = focused instanceof HTMLElement && !focused.checkVisibility()
  if (
    panel.contains(focused) ||
    (!fromDialog && document.activeElement !== focused && !focusOnNothing())
  )
    return false
  const feed = panel.querySelector<HTMLElement>(
    '[data-transcript-active="true"] [data-overlay-scroller]',
  )
  if (!feed) return false
  placeFocus(feed, { preventScroll: true })
  return true
}

function leftVisiblePanel(previous: string[], current: string[], closed: boolean) {
  return (
    (previous.length > 0 && !current.length) ||
    (closed && previous.some((key) => !current.includes(key)))
  )
}

function lostFocus({ inside, focused }: Start, closedFromStrip: boolean) {
  return (
    ((inside || closedFromStrip) && focusOnNothing()) ||
    (inside && document.activeElement === focused && focused?.closest('[inert]'))
  )
}

/** Returning from a document or a related card should land on the link
 * that opened it. The panel owns that memory and releases it on unmount. */
export function useWorkspaceFocus({
  workspace,
  headers,
  props,
  selected,
  otherSelections,
  compact,
  focusSelected,
}: Input) {
  const { lastFocus, notePaneFocus, walkPanes } = usePaneWalk(
    () => workspace.value,
    '[data-workspace-panel], [data-empty-group]',
  )
  useEventListener(workspace, 'focusin', notePaneFocus)
  useEventListener(workspace, 'keydown', (event) => {
    if (event.key === 'F6' && !event.defaultPrevented && overlayTop() === null) walkPanes(event)
  })

  // Pointer clicks return directly to the control they left. Arrow keys
  // leave the keyboard on the strip to continue walking the other tabs.
  let pointerTab: string | undefined
  useEventListener(
    headers,
    'click',
    (event) => {
      const control =
        event.target instanceof Element && event.detail && !event.defaultPrevented
          ? event.target.closest('[data-workspace-tabs] [aria-selected]')
          : null
      pointerTab = control?.querySelector<HTMLElement>('[data-workspace-tab]')?.dataset.workspaceTab
    },
    { capture: true },
  )
  useEventListener(workspace, 'keydown', () => {
    pointerTab = undefined
  })

  const outside = new Map<string, Return>()
  function remember(key: string, { origin, inside, focused }: Start) {
    if (!inside && focused instanceof HTMLElement && focused !== document.body)
      outside.set(key, opener(focused))
    else if (origin && origin.dataset.key !== key) outside.delete(key)
  }
  function forgetClosed(previous: string) {
    const source = outside.get(previous)
    for (const id of outside.keys()) {
      if (!props.tabs.some((item) => item.key === id)) outside.delete(id)
    }
    return source
  }
  function restore(panel: Element, from: Start, pointer: boolean, closed: boolean) {
    if (from.inStrip && !closed && !pointer) return false
    const remembered = lastFocus.get(panel)
    if (
      (from.origin || pointer || focusOnNothing()) &&
      remembered &&
      remembered !== panel &&
      panel.contains(remembered)
    )
      placeFocus(remembered, { preventScroll: true })
    // A card handles its opening focus, including a lazy inspector replacing
    // its loading frame. Give it time to do so.
    return !closed && Boolean(panel.querySelector('[data-workspace-card]'))
  }

  // The router may briefly leave no panels while restoring the last module.
  let returnToStrip = false
  function isNewReader(key: string, previous: string, reopened: boolean) {
    return selected.value?.kind === 'conversation' && (key !== previous || reopened)
  }
  watch(
    [
      () => props.active,
      otherSelections,
      compact,
      () => props.tabs.length,
      () => selected.value?.openings,
    ],
    async ([key, beside, , count, now], [previous, wasBeside, , before, earlier]) => {
      const start = beforeRender(workspace.value)
      const pointer = start.inStrip && pointerTab === key
      pointerTab = undefined
      const closed = count < before
      const destination = closed ? forgetClosed(previous) : undefined
      if (closed) returnToStrip = start.inStrip
      if (!count) return
      const strip = returnToStrip
      returnToStrip = false
      const opening = !start.inStrip && !closed && isNewReader(key, previous, now !== earlier)
      if (opening) remember(key, start)
      // A closed reader can reveal another tab in its own group while the
      // address still belongs to the editor that opened it.
      // Reopening the addressed card from another group changes neither the URL nor
      // the selected tab. Send the keyboard back to the control holding the draft.
      const reopened = selected.value?.kind === 'card' && key === previous && now !== earlier
      const returning = reopened || previous !== key || leftVisiblePanel(wasBeside, beside, closed)
      await nextTick()
      if (key !== props.active || overlayTop() !== null) return
      if (destination && returning && returnOutside(destination)) return
      const panel = workspace.value?.querySelector(`[data-key="${key}"]`)
      if (opening && panel && enterReader(panel, start)) return
      if (returning && panel && restore(panel, start, pointer, strip)) return
      if (lostFocus(start, strip)) focusSelected()
    },
  )
}
