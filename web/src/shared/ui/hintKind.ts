/** What a surface tells the hint manager (`hintManager.ts`) of the hints it draws, and what the manager shows. */

import type { Point } from '@/shared/ui/hintWay.ts'

/** How one kind of hint finds its anchors. When any of them shows is the manager's. */
export interface HintKind {
  /** Whether its surface is worked on, not only read: a press on it keeps it. */
  interactive?: boolean
  /**
   * Whether the point stands within its shown surface, which lies over its anchor and lets the
   * pointer through to what it covers: no event says the pointer is on such a surface.
   */
  covers?: (x: number, y: number) => boolean
  /** The anchor focus on `target` asks for, or null. */
  focusedAnchor: (target: Element) => HTMLElement | null
  /** Whether its surface holds itself up now, against the pointer, a drag and focus leaving. */
  holds?: (anchor: HTMLElement) => boolean
  /** Whether the anchor speaks for an area, each part of which asks again after a press. */
  isArea: (anchor: HTMLElement) => boolean
  /** The anchor the pointer on `target`, standing at `at` where it moved to, asks for, or null. */
  pointedAnchor: (target: Element, at: Point | null) => HTMLElement | null
  /**
   * The box of its shown surface where the pointer can enter it from its anchor, or null where
   * it lets the pointer through: the pointer heading there keeps it over what lies between.
   */
  reachable?: () => DOMRect | null
  /**
   * Whether the pointer at the point reaches what the anchor's hint speaks for, where the target
   * the anchor was found from takes the pointer past it: asked as the pointer arrives and again as
   * it moves within that target (`hintReach.ts`). Without it the anchor is reached anywhere on it.
   */
  reaches?: (anchor: HTMLElement, x: number, y: number) => boolean
  /** Whether the anchor's hint may show now: asked as it would open. */
  shows: (anchor: HTMLElement) => boolean
}

/** What raised a hint: the pointer resting on its anchor, or focus a key brought there. */
export type Raiser = 'pointer' | 'focus'

export interface ShownHint {
  readonly anchor: HTMLElement
  readonly by: Raiser
  readonly kind: string
  /** It showed after the pointer's rest rather than at once, so its surface may settle in. */
  readonly rested: boolean
}
