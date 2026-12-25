/** How a strip lays its tabs out: which board it keeps in sight, and the room each one has. */
import { workspaceLabelParts } from '@/app/composables/workspaceEntry.ts'

import { titleRuns } from '@/shared/lib/titleRuns.ts'
import { drawnText } from '@/shared/ui/textRuns.ts'

interface StripTab {
  key: string
  kind: string
  label: string
  board?: boolean
  boardKey?: string
}

/** Below this a strip has no room for the board beside the tab being read. */
const PINNED_FROM = 640

/** The board a strip keeps in sight: the one the selected card stands on, or its first. */
function pinnedIn(tabs: readonly StripTab[], selected: string | null, width: number) {
  if (width < PINNED_FROM) return -1
  const board = tabs.find((tab) => tab.key === selected)?.boardKey ?? selected
  const own = tabs.findIndex((tab) => tab.board && tab.key === board)
  return own < 0 ? tabs.findIndex((tab) => tab.board) : own
}

/** A label that gives way once the strip is short of room; a shorter one always stands whole. */
const longLabel = (label: string) => label.length > 12

function columnOf({ kind, label }: StripTab, pinned: boolean) {
  if (pinned) return 'max-content'
  if (kind === 'card') return 'var(--card-tab)'
  return longLabel(label) ? 'var(--long-tab)' : 'max-content'
}

/** A card's number already tells it apart, so it keeps the number and the title's beginning. */
export function stripLabelParts(tab: StripTab, tabs: readonly StripTab[]) {
  return tab.kind === 'card'
    ? [drawnText(titleRuns(tab.label))]
    : workspaceLabelParts(tab.label, tabs)
}

export function stripLayout<T extends StripTab>(
  listed: readonly T[],
  selected: string | null,
  width: number,
) {
  const pinned = pinnedIn(listed, selected, width)
  return {
    pinned,
    index: listed.findIndex((tab) => tab.key === selected),
    columns: listed.map((tab, place) => columnOf(tab, place === pinned)).join(' '),
    tabs: listed.map((tab, place) => ({
      ...tab,
      pinned: place === pinned,
      // Its column is held open by a copy of its label: a pinned tab spans the row, and a long
      // one is as wide as its label up to the least a long tab gives way to.
      held: place === pinned || (tab.kind !== 'card' && longLabel(tab.label)),
      column: place + 1,
      // A sticky close button needs the rest of the row to travel along, as its tab does.
      closeColumn: place === pinned ? `${place + 1} / -1` : place + 1,
    })),
  }
}
