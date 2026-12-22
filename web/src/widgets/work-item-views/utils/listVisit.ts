import { nextTick } from 'vue'

/**
 * The visible order of a view, the list or the board, when a card was opened from it, and where
 * the reader is in it. New matches never silently enter a visit.
 */
export interface ListVisit {
  /** The card opened, or the one the visit has since gone on to. */
  reference: string
  references: readonly string[]
  /** The scroll the card was opened at; absent once the visit has gone on. */
  scroll?: { left: number; top: number }
}

/** What the reader has `decided` stays in the visit, though the decision took it out of the view. */
export function visitNeighbours(
  original: readonly string[],
  visible: readonly string[],
  reference: string,
  decided: ReadonlySet<string> = new Set(),
) {
  const at = original.indexOf(reference)
  if (at < 0) return null
  const allowed = new Set([...visible, ...decided])
  const remaining = original.filter((entry) => allowed.has(entry))
  const position = remaining.indexOf(reference)
  return {
    previous:
      original
        .slice(0, at)
        .reverse()
        .find((entry) => allowed.has(entry)) ?? null,
    next: original.slice(at + 1).find((entry) => allowed.has(entry)) ?? null,
    position: position < 0 ? null : position + 1,
    total: remaining.length,
    changed: remaining.length !== original.length,
  }
}

/** The next card after `reference` that awaits a decision, or else one skipped before it. */
export function nextAwaiting(
  original: readonly string[],
  reference: string,
  awaits: (reference: string) => boolean,
): string | null {
  const at = original.indexOf(reference)
  const following = [...original.slice(at + 1), ...original.slice(0, Math.max(at, 0))]
  return following.find((entry) => awaits(entry)) ?? null
}

/** The card a return lands on: the reader's own, or the nearest one still in the view. */
export function visitLanding(visit: ListVisit, visible: readonly string[]): string | undefined {
  const spot = visitNeighbours(visit.references, visible, visit.reference)
  return spot?.position ? visit.reference : (spot?.next ?? spot?.previous ?? visible[0])
}

/** Restore the original pixel offset without scrolling a replacement row out of view. */
export async function restoreListFocus(
  box: HTMLElement,
  visit: ListVisit,
  { visible, tree }: { tree: boolean; visible: readonly string[] },
  reveal: (reference: string) => void,
) {
  const reference = visitLanding(visit, visible)
  if (!reference) return
  const selector = `${(tree ? 'tbody tr[data-reference=' : '.list-open[data-reference=') + CSS.escape(reference)}]`
  const find = () => box.querySelector<HTMLElement>(selector)
  if (!find()) {
    reveal(reference)
    await nextTick()
  }
  if (!box.isConnected) return
  const control = find()
  if (!control) return
  const place = reference === visit.reference ? visit.scroll : undefined
  if (place) {
    box.scrollTop = place.top
    box.scrollLeft = place.left
  }
  control.focus({ preventScroll: Boolean(place) })
  const rect = control.getBoundingClientRect()
  const bounds = box.getBoundingClientRect()
  if (place && (rect.bottom <= bounds.top || rect.top >= bounds.bottom) && bounds.height > 0)
    control.scrollIntoView({ block: 'nearest', inline: 'nearest' })
}
