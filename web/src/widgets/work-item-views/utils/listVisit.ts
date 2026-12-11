import { nextTick } from 'vue'

/** The visible order when a card was opened. New matches never silently enter a visit. */
export interface ListVisit {
  left: number
  reference: string
  references: readonly string[]
  top: number
}

export function visitNeighbours(
  original: readonly string[],
  visible: readonly string[],
  reference: string,
) {
  const at = original.indexOf(reference)
  if (at < 0) return null
  const allowed = new Set(visible)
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

/** Restore the original pixel offset without scrolling a replacement row out of view. */
export async function restoreListFocus(
  box: HTMLElement,
  visit: ListVisit,
  { visible, tree }: { tree: boolean; visible: readonly string[] },
  reveal: (reference: string) => void,
) {
  const spot = visitNeighbours(visit.references, visible, visit.reference)
  const reference = spot?.position ? visit.reference : (spot?.next ?? spot?.previous ?? visible[0])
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
  const original = reference === visit.reference
  if (original) {
    box.scrollTop = visit.top
    box.scrollLeft = visit.left
  }
  control.focus({ preventScroll: original })
  const rect = control.getBoundingClientRect()
  const bounds = box.getBoundingClientRect()
  if (original && (rect.bottom <= bounds.top || rect.top >= bounds.bottom) && bounds.height > 0)
    control.scrollIntoView({ block: 'nearest', inline: 'nearest' })
}
