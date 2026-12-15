import { nextTick, watch } from 'vue'

import { focusOnNothing } from '@/shared/lib/focusRight.ts'
import { moveFocus } from '@/shared/lib/moveFocus.ts'

/**
 * What held focus takes it back, as a key or a press put it there, if it still stands, and is
 * shown where it stands now (`placeFocus`): what the wait put above it can have pushed it out of
 * its scroller, as a refusal's notice pushed a step's box past the drawer's foot on a phone.
 * If it went with its row or panel, use the title of the section it was in. Make the
 * title programmatically focusable until it loses focus.
 */
function backOn(held: HTMLElement, section: HTMLElement | null) {
  if (held.isConnected) {
    moveFocus(held)
    return
  }
  if (!section?.isConnected) return

  const title = section.querySelector<HTMLElement>('h2, h3, h4') ?? section
  if (title.hasAttribute('tabindex')) {
    moveFocus(title)
    return
  }

  title.tabIndex = -1
  const clearStop = () => title.removeAttribute('tabindex')
  moveFocus(title)
  if (document.activeElement === title) title.addEventListener('blur', clearStop, { once: true })
  else clearStop()
}

/**
 * Gives the focus back after a wait that disabled what held it. A form disables its controls
 * while a write it sent or a read it asked for waits, and the browser takes focus off a
 * control disabled under it, to the page: a refused write or a failed read then left the
 * reader there, and the next Tab began wherever the browser chose. So the control in `scope` that has focus as `waiting` turns true is read then,
 * before the render that disables it, and once the wait ends and focus still stands on nothing
 * (`focusOnNothing`), `giveBack` is handed it, for the form to put the focus there or where its
 * own rule says. By default it goes back to that control or to its section's title if
 * the control went away and the section names itself with `data-focus-return-section`.
 * A reader who put focus somewhere meanwhile keeps it there.
 */
export function useFocusThroughWait(
  scope: () => Element | null | undefined,
  waiting: () => boolean,
  giveBack?: (held: HTMLElement) => void,
): void {
  let held: { control: HTMLElement; section: HTMLElement | null } | null = null
  watch(
    waiting,
    (now) => {
      if (now) {
        const focused = document.activeElement
        held =
          focused instanceof HTMLElement && scope()?.contains(focused)
            ? {
                control: focused,
                section: focused.closest<HTMLElement>('[data-focus-return-section]'),
              }
            : null
        return
      }
      const had = held
      held = null
      if (had)
        void nextTick(() => {
          if (!focusOnNothing()) return
          if (giveBack) giveBack(had.control)
          else backOn(had.control, had.section)
        })
    },
    { flush: 'pre' },
  )
}
