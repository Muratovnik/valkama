/**
 * How the side panel's list opens a session: one press for the whole list, held above its rows
 * (`NavWorkGroup`). A session's own row and «Open session» on an item's row hand their press here.
 *
 * What was pressed is read at the press and kept until the next one, so the status region
 * names the session the row stood for after a refresh has dropped the row. One press is planned
 * at a time, and while the window's panel is open no row takes another.
 */
import { inject, provide, shallowRef } from 'vue'
import type { InjectionKey, ShallowRef } from 'vue'

import type { OpenTarget } from '@/features/session-open/openPlan.ts'
import { useOpenPanel, useOpenPress } from '@/features/session-open/openPress.ts'
import type { OpenPanelState } from '@/features/session-open/openPress.ts'

/** A press on a row: which row, the session it opens, and whose session it is in words. */
interface RowPress {
  key: string
  name: string
  target: OpenTarget
}

interface RowOpen {
  /** Whether this row's press is still being planned. */
  busy: (key: string) => boolean
  press: (pressed: RowPress) => void
}

const ROW_OPEN: InjectionKey<RowOpen> = Symbol('nav-row-open')

/** The list's one opener, given to its rows; it answers with the panel a press can open. */
export function provideRowOpen(): Readonly<ShallowRef<OpenPanelState | null>> {
  const pressed = shallowRef<RowPress | null>(null)
  const panel = useOpenPanel()
  const { busy, press } = useOpenPress(
    () => pressed.value?.target ?? { kind: 'session', session: '' },
    () => pressed.value?.name ?? '',
  )
  provide(ROW_OPEN, {
    busy: (key) => busy.value && pressed.value?.key === key,
    press(next) {
      if (busy.value || panel.value !== null) return
      pressed.value = next
      void press()
    },
  })
  return panel
}

/** The opener of the list a row stands in. */
export function useRowOpen(): RowOpen {
  const opener = inject(ROW_OPEN, null)
  if (opener === null) throw new Error('A row opens its session only inside the list')
  return opener
}
