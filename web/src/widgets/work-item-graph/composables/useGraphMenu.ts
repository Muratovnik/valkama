/**
 * The ways into a card's menu on the field, and what the menu is open on.
 *
 * The browser's own gesture for a menu opens it: the right button at the pointer, the menu key
 * and Shift+F10 at the edge of the card in focus. A finger or a pen held still opens it too:
 * iOS sends no `contextmenu` for one, and the camera takes the same press for a pan as soon as
 * it slips further than a press may (`PRESS_SLOP`). The third way is the «…» under a mouse or at
 * the keyboard's card (`GraphMenuSign`), for a person who does not know of the others.
 *
 * A card has a menu, and so has a goal by its frame: its header at any zoom, and far out the
 * ground that opens it (`GraphFrame`). Everywhere else the browser's menu comes up as it did.
 *
 * While a finger holds the menu open the camera stays: the moves that would pan do not reach
 * it. The click the browser sends as that finger lets go is not a press on the card.
 */
import { computed, shallowRef, watch } from 'vue'
import type { Ref } from 'vue'

import { useEventListener, useTimeoutFn } from '@vueuse/core'

import { PRESS_SLOP } from '@/widgets/work-item-graph/utils/graphGeometry.ts'
import { frameTarget } from '@/widgets/work-item-graph/utils/graphWalk.ts'

import type { MenuPlace } from '@/shared/ui/menuEntries.ts'

/** How long a still finger waits, the platforms' own long press. */
const HOLD_MS = 500
/** The button of an event no pointer's button sent. */
const KEYED = -1

/** The card or the goal's frame a menu is about. */
export interface GraphMenuTarget {
  frame: boolean
  id: string
}

export interface OpenGraphMenu extends GraphMenuTarget {
  at: MenuPlace
}

interface MenuInput {
  canvas: Readonly<Ref<HTMLElement | null>>
  /** Whether the field draws this target now; a menu goes with what it was about. */
  drawn: (target: GraphMenuTarget) => boolean
  /** The field is asking for something else, so it opens no menu. */
  held: () => boolean
}

/** What stands at an element of the field: a card, a goal's frame, or nothing with a menu. */
function targetAt(element: EventTarget | null): GraphMenuTarget | null {
  if (!(element instanceof Element)) return null
  const card = element.closest<HTMLElement>('.flow-node-card[data-walk-target]')
  if (card?.dataset.walkTarget) return { frame: false, id: card.dataset.walkTarget }
  const frame =
    element.closest('[data-frame-head]')?.closest<HTMLElement>('[data-frame]') ??
    (element.matches('.graph-frame.ground-opens') ? (element as HTMLElement) : null)
  return frame?.dataset.frame ? { frame: true, id: frame.dataset.frame } : null
}

export function useGraphMenu({ canvas, drawn, held }: MenuInput) {
  const open = shallowRef<OpenGraphMenu | null>(null)
  /** What a mouse is over, or the keyboard stands on. */
  const inHand = shallowRef<GraphMenuTarget | null>(null)

  /** The button the menu gives focus back to: the card's own, or the goal's in its header. */
  function control({ frame, id }: GraphMenuTarget): HTMLElement | null {
    const target = frame ? frameTarget(id) : id
    return (
      canvas.value?.querySelector<HTMLElement>(`[data-walk-target="${CSS.escape(target)}"]`) ?? null
    )
  }

  function openAt(target: GraphMenuTarget, box: DOMRect) {
    open.value = {
      ...target,
      at: { getBoundingClientRect: () => box, returnTo: () => control(target) },
    }
  }
  /** At the pointer. */
  const openAtPoint = (target: GraphMenuTarget, x: number, y: number) =>
    openAt(target, new DOMRect(x, y, 0, 0))
  /** Under what stands for the target: its card, or the sign that was pressed. */
  const openUnder = (target: GraphMenuTarget, element: Element | null) => {
    if (element) openAt(target, element.getBoundingClientRect())
  }

  const askable = (element: EventTarget | null) => {
    const target = held() ? null : targetAt(element)
    return target && drawn(target) ? target : null
  }

  useEventListener(canvas, 'contextmenu', (event: MouseEvent) => {
    const target = askable(event.target)
    if (!target) return
    event.preventDefault()
    // The finger already holding a menu open: a browser that has a gesture of its own sends it too.
    if (holding) return
    // A key's menu event carries no button of a pointer, and names the middle of the card.
    if (event.button === KEYED) openUnder(target, event.target as Element)
    else openAtPoint(target, event.clientX, event.clientY)
  })

  /** Where a finger went down on a target, until it slips, lifts or has waited long enough. */
  let press: { id: number; target: GraphMenuTarget; x: number; y: number } | null = null
  /** The finger that opened the menu has not lifted yet. */
  let holding = false
  /** The click that finger ends in. */
  let swallow = false
  const { start, stop } = useTimeoutFn(
    () => {
      if (!press) return
      holding = true
      swallow = true
      openAtPoint(press.target, press.x, press.y)
      press = null
    },
    HOLD_MS,
    { immediate: false },
  )
  function letGo() {
    press = null
    stop()
  }
  const first = { capture: true, passive: true }
  useEventListener(
    canvas,
    'pointerdown',
    (event: PointerEvent) => {
      swallow = false
      holding = false
      letGo()
      if (event.pointerType === 'mouse' || !event.isPrimary) return
      const target = askable(event.target)
      if (!target) return
      press = { id: event.pointerId, target, x: event.clientX, y: event.clientY }
      start()
    },
    first,
  )
  useEventListener(
    canvas,
    'pointermove',
    (event: PointerEvent) => {
      if (press?.id !== event.pointerId) return
      if (Math.hypot(event.clientX - press.x, event.clientY - press.y) > PRESS_SLOP) letGo()
    },
    first,
  )
  useEventListener(
    canvas,
    ['pointerup', 'pointercancel'],
    () => {
      letGo()
      holding = false
    },
    first,
  )
  // The camera listens to touches on a part of the field, so a move stopped here never pans.
  useEventListener(canvas, 'touchmove', (event: Event) => holding && event.stopPropagation(), first)
  useEventListener(
    canvas,
    'click',
    (event: MouseEvent) => {
      if (!swallow || event.detail === 0) return
      swallow = false
      event.preventDefault()
      event.stopImmediatePropagation()
    },
    { capture: true },
  )

  useEventListener(canvas, 'pointerover', (event: PointerEvent) => {
    if (event.pointerType !== 'mouse') return
    // The sign itself stands for the target it is drawn at.
    if (event.target instanceof Element && event.target.closest('[data-graph-menu-sign]')) return
    inHand.value = askable(event.target)
  })
  useEventListener(canvas, 'pointerleave', () => (inHand.value = null))
  useEventListener(canvas, 'focusin', (event: FocusEvent) => {
    if (!(event.target instanceof Element) || !event.target.matches(':focus-visible')) return
    // A header's ring runs round the corner the sign stands at, so there the keys show none.
    const target = askable(event.target)
    inHand.value = target?.frame ? null : target
  })
  useEventListener(canvas, 'focusout', () => {
    if (!open.value) inHand.value = null
  })

  watch(
    () => open.value !== null && !drawn(open.value),
    (gone) => {
      if (gone) open.value = null
    },
  )

  return {
    close: () => (open.value = null),
    /** Whether the menu is open on this item. */
    isOn: (id: string) => open.value?.id === id,
    open: computed(() => open.value),
    openUnder,
    /** What the «…» stands at: what the menu is open on, else what is in hand. */
    signAt: computed(() => {
      const target = open.value ?? inHand.value
      return target && drawn(target) ? target : null
    }),
  }
}
