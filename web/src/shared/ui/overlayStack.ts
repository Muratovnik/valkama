import { shallowRef } from 'vue'

import { until } from '@vueuse/core'

import { isNoPlace } from '@/shared/lib/focusRight.ts'
import { placeFocus } from '@/shared/lib/scriptedFocus.ts'

/** A live host lease; its focus target belongs to the surface it covered. */
export interface OverlayOwnership {
  readonly allowPagePointer: boolean
  readonly id: number
  readonly layer: 'drawer' | 'command'
  /** The page opener and the control inside a covered dialog can differ. */
  readonly returnTo: { page: HTMLElement | null; parent: HTMLElement | null }
  /** Closes the host; called with the Escape that asked for it. */
  readonly dismiss: (event: KeyboardEvent) => void
  readonly surface: () => HTMLElement | null
}

type OverlaySession = { focus: HTMLElement | null; overflow: string }

let nextOverlayOwnershipId = 0
const owners = shallowRef<readonly OverlayOwnership[]>([])
let session: OverlaySession | null = null
let restoreScheduled = false
let pendingFocus: HTMLElement | null = null

function activeElement(): HTMLElement | null {
  if (typeof document === 'undefined') return null
  const element = document.activeElement
  return element instanceof HTMLElement && element !== document.body ? element : null
}

function scheduleRestore() {
  if (restoreScheduled) return
  restoreScheduled = true
  queueMicrotask(() => {
    restoreScheduled = false
    const top = owners.value.at(-1)
    const target = returnPlace(pendingFocus)
    pendingFocus = null
    if (top) {
      if (target?.isConnected && top.surface()?.contains(target)) placeFocus(target)
      return
    }
    const finished = session
    session = null
    if (typeof document !== 'undefined' && finished) {
      document.body.style.overflow = finished.overflow
      document.removeEventListener('keydown', dismissTop)
    }
    const opener = returnPlace(finished?.focus ?? null)
    if (opener?.isConnected && !opener.closest('[inert], [hidden], :disabled')) placeFocus(opener)
  })
}

/** What takes focus for a control that left the page with the card that held it. */
const standIns = new WeakMap<HTMLElement, HTMLElement>()

/**
 * A press on a card can open a surface that closes the card: focus then goes back to what the
 * card was raised from, since the control pressed is gone.
 */
export function standInFor(control: HTMLElement, instead: HTMLElement) {
  standIns.set(control, instead)
}

/** Where focus goes back to for `control`: itself, or what stands in for it once it is gone. */
export const returnPlace = (control: HTMLElement | null) =>
  control && !control.isConnected ? standIns.get(control) : control

let touched = false
if (typeof document !== 'undefined') {
  const touch = () => {
    touched = true
  }
  document.addEventListener('keydown', touch, { capture: true, once: true })
  document.addEventListener('pointerdown', touch, { capture: true, once: true })
}

/** Whether this page has had a key or a pointer yet, which it starts over from on a reload. */
export const pageWasTouched = () => touched

/**
 * Escape belongs to the top overlay, inside it or once focus has fallen out.
 *
 * Each host heard it on its own root, so once the control holding focus was
 * disabled or replaced — a refused answer, a failed refresh — focus fell to the
 * page body, the key never reached the root, and the dialog could no longer be
 * closed from the keyboard. The document hears it now, for whichever host is on
 * top: pressed inside its surface, or on the body focus fell to. A key pressed
 * anywhere else belongs there — a choice list portalled out of the dialog
 * closes itself and leaves the dialog open — and one already handled is
 * prevented.
 */
function dismissTop(event: KeyboardEvent) {
  if (event.key !== 'Escape' || event.isComposing || event.defaultPrevented) return
  const top = owners.value.at(-1)
  const host = top?.surface()?.closest('.overlay-host')
  const target = event.target instanceof Element ? event.target : null
  const fallen = target === document.documentElement || isNoPlace(target)
  if (top && (fallen || (host && target?.closest('.overlay-host') === host))) top.dismiss(event)
}

/** Keep the page's original focus and scroll state until every live host closes. */
export function claimOverlayOwnership(
  surface: () => HTMLElement | null,
  layer: OverlayOwnership['layer'],
  dismiss: OverlayOwnership['dismiss'],
  options: { allowPagePointer?: boolean; resume?: OverlayOwnership['returnTo'] } = {},
): OverlayOwnership {
  if (!session) {
    session = {
      focus: options.resume?.page ?? activeElement(),
      overflow: typeof document === 'undefined' ? '' : document.body.style.overflow,
    }
    if (typeof document !== 'undefined') document.addEventListener('keydown', dismissTop)
  }
  // A tab can resume during the same tick in which the old tab released its
  // last dialog. Keep the scroll lock but return to the resumed tab's opener.
  if (!owners.value.length && options.resume) session.focus = options.resume.page
  const lease: OverlayOwnership = {
    allowPagePointer: options.allowPagePointer ?? false,
    dismiss,
    id: ++nextOverlayOwnershipId,
    layer,
    returnTo: options.resume ?? {
      page: session.focus,
      parent: owners.value.length ? activeElement() : null,
    },
    surface,
  }
  const next = [...owners.value]
  const commandIndex = next.findIndex((owner) => owner.layer === 'command')
  if (layer === 'drawer' && commandIndex !== -1) next.splice(commandIndex, 0, lease)
  else next.push(lease)
  owners.value = next
  pendingFocus = null
  if (typeof document !== 'undefined') document.body.style.overflow = 'hidden'
  return lease
}

/** Reactive ownership lets covered hosts suspend their modal semantics and input. */
export function ownsOverlay(lease: OverlayOwnership | null): boolean {
  return lease !== null && owners.value.at(-1)?.id === lease.id
}

/** The surface on top now, or null with none open: it changes whenever one opens or closes. */
export const overlayTop = () => owners.value.at(-1)?.id ?? null

/** The surface on top itself, for focus that has nowhere else to go. */
export const overlaySurface = () => owners.value.at(-1)?.surface()

/** How long a surface asked to close may take to leave before it counts as staying. */
const LEAVES_WITHIN_MS = 1000

/**
 * Closes what stands over `element`, the top first, as Escape would close each. A surface that
 * stays, as one asking about a draft does, ends it: the reader answers that first.
 */
export async function closeOver(element: Element) {
  for (let top = owners.value.at(-1); top; top = owners.value.at(-1)) {
    if (top.surface()?.contains(element)) return
    const { id } = top
    top.dismiss(new KeyboardEvent('keydown', { key: 'Escape' }))
    await until(owners).toMatch((left) => left.at(-1)?.id !== id, { timeout: LEAVES_WITHIN_MS })
    if (owners.value.at(-1)?.id === id) return
  }
}

/** Only the top, opted-in drawer lets pointer input reach registered page controls. */
export const overlayAllowsPagePointer = () => owners.value.at(-1)?.allowPagePointer === true

/** The surface that limits the page's visible area while its registered controls are usable. */
export function overlayPagePointerSurface(): HTMLElement | null {
  const top = owners.value.at(-1)
  return top?.allowPagePointer ? top.surface() : null
}

/**
 * A popup open on the page: the control that owns it says it is expanded, as WAI-ARIA has
 * a combobox and every control with a popup say (Reka's menus, selects and comboboxes, and
 * a field driving a list of its own), or Reka's floating content says it is open. A
 * hint or a reference's card is no popup: its surface, open as it is, says it is a hint's
 * (`data-hint-surface`).
 */
const OPEN_POPUP = [
  '[role="combobox"][aria-expanded="true"]',
  '[aria-haspopup]:not([aria-haspopup="false"])[aria-expanded="true"]',
  '[data-reka-popper-content-wrapper] > [data-state="open"]:not([data-hint-surface])',
].join(', ')

/**
 * Whether a menu, a choice list or another popup is open on the page. It takes no lease
 * here, since it closes itself on the next press outside it; read it at the moment it
 * matters, as a key is pressed.
 */
export const popupOpen = () =>
  typeof document !== 'undefined' && document.querySelector(OPEN_POPUP) !== null

/**
 * The surface of a popup open on the page: Reka's floating content that is no hint's (a menu, a
 * choice list, a combobox's list), on its way in or standing, and a panel a press pinned open
 * (`data-popup-surface`, as `InfoTip`'s). A control that says it is expanded names no surface:
 * the command palette's field is always expanded, over a list that is the palette itself.
 */
const POPUP_SURFACE = [
  '[data-reka-popper-content-wrapper] > :not([data-hint-surface]):not([data-state="closed"])',
  '[data-popup-surface]',
].join(', ')

/**
 * Whether `element` stands under an open popup, outside every popup open on the page: one
 * surface speaks at a time, so an open menu or a pinned help silences the hints under it, and
 * the hints of its own rows still speak.
 */
export function underPopup(element: Element): boolean {
  if (typeof document === 'undefined') return false
  const surfaces = [...document.querySelectorAll(POPUP_SURFACE)]
  return surfaces.length > 0 && !surfaces.some((surface) => surface.contains(element))
}

/** Remove only this lease; stale releases cannot dismiss or unlock another host. */
export function releaseOverlayOwnership(lease: OverlayOwnership | null): void {
  if (!lease) return
  const index = owners.value.findIndex((owner) => owner.id === lease.id)
  if (index === -1) return
  const wasTop = index === owners.value.length - 1
  owners.value = owners.value.filter((owner) => owner.id !== lease.id)
  if (!wasTop) return
  pendingFocus = lease.returnTo.parent
  // Keep the session through this microtask so same-tick replacements inherit it.
  scheduleRestore()
}
