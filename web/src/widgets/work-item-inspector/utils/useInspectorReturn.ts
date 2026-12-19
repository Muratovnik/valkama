import { computed, nextTick, ref, watch } from 'vue'
import type { Ref } from 'vue'

import { useEventListener, useTimeoutFn } from '@vueuse/core'

import type {
  ChainView,
  InspectorReturn,
} from '@/widgets/work-item-inspector/utils/inspectorReturn.ts'

import type { ChainScope } from '@/shared/api/planningChainApi.ts'

interface Scroller {
  $el?: Element
  position(): InspectorReturn['scroll']
  restore(at: InspectorReturn['scroll']): void
}

/**
 * How long a card coming back stands unpainted for its chain: about what a normal read
 * takes. The record is in hand by then, and the chain is one section of it.
 */
const HOLD_MS = 250

interface ChainReading {
  /** The section's element, which a card opened on its own chain brings into view. */
  $el?: unknown
  restore(view: Omit<ChainView, 'scope'>): Promise<void>
  reveal(reference: string): Promise<HTMLElement | null>
  view(): Omit<ChainView, 'scope'>
}

/** What the card was opened with, read as the card's own props. */
interface CardOpening {
  readonly reference: string
  /** The section the page it was opened from shows it on first, such as its System events. */
  readonly opensOn?: string | null
  /** The address names the card's own chain, in this scope: the graph was asked for from here. */
  readonly ownChain?: ChainScope | null
  /** The point this card was opened to return to, if it was reached by Back. */
  readonly returnTo?: InspectorReturn | null
}

interface ReturnOptions {
  card: CardOpening
  chain: Ref<ChainReading | null>
  frame: Ref<Scroller | null>
  scope: Ref<ChainScope>
  section: Ref<string>
  /** The record has answered, so the card has something to show. */
  read: () => boolean
  /** The item and its chain have both answered, so the body is as tall as it will be. */
  settled: () => boolean
}

// Analytics links leave the document. Keep the return point on this history
// entry only, preserving the router's own state and the card's public URL.
function takeAnalyticsReturn(reference: string): InspectorReturn | null {
  const state = window.history.state
  const saved = state?.cardAnalytics
  if (saved?.reference !== reference || !Number.isFinite(saved.scroll)) return null
  window.history.replaceState({ ...state, cardAnalytics: null }, '')
  return { reference, scroll: saved.scroll, section: 'analytics', opened: saved.link, chain: null }
}

/**
 * Leaving a card for another opened from it, and coming back to it by Back.
 *
 * Leaving reads where the card stands — the section, how far it was read, the
 * groups of Relations opened or folded, the chain's scope, lane and open groups,
 * and which card was opened. Coming back puts all of it back once the card's
 * answers are in, then focuses the row that was opened. The parent used to reopen
 * at its top, so walking a chain member by member cost a scroll back down after
 * every step. A card a page opened on one of its sections (`opensOn`) shows that section
 * first, unless Back is what brought it.
 *
 * Until it has, `holding` says so: the card has a place to go to, and whatever it would
 * show before that stands somewhere else and jumps. That holds for a moment and no more.
 * A chain that has not answered by then may never answer, and the card was an empty panel
 * for as long as it took, so the card shows and goes as far down as it can without it. If
 * the chain does answer, it moves once to the place, unless the reader has moved on.
 */
export function useInspectorReturn(options: ReturnOptions) {
  const { card } = options
  const point =
    card.returnTo?.reference === card.reference
      ? card.returnTo
      : takeAnalyticsReturn(card.reference)
  function rememberAnalytics(event: MouseEvent) {
    if (
      event.button ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey ||
      event.metaKey ||
      event.defaultPrevented
    )
      return
    const target = event.target
    const link =
      target instanceof Element
        ? target.closest<HTMLElement>('[data-card-analytics]')?.dataset.cardAnalytics
        : null
    if (!link) return
    const cardAnalytics = {
      reference: card.reference,
      link,
      scroll: options.frame.value?.position() ?? 0,
    }
    window.history.replaceState({ ...window.history.state, cardAnalytics }, '')
  }
  /**
   * The groups of Relations the reader opened or folded. They hold while the card is open, so
   * a tab away and back finds them as they were, and come back with it by Back, where a group
   * opened to reach a row would otherwise fold again and the scroll would land past it.
   */
  const relationsOpened = ref<Record<string, boolean>>({ ...point?.relations })
  if (point) {
    options.section.value = point.section
    if (point.chain) options.scope.value = point.chain.scope
  }

  if (!point && card.ownChain) openOnChain(card.ownChain)
  else if (!point && card.opensOn) options.section.value = card.opensOn

  /**
   * Back after «Show on graph» is the card again, over the graph of its own chain, and it opens
   * where that graph was asked for: its Chain, in the scope the graph drew and in view once the
   * card's answers are in. It reopened on Overview, a tab away from the chain.
   */
  function openOnChain(scope: ChainScope) {
    options.section.value = 'relations'
    options.scope.value = scope
    const stop = watch(
      options.settled,
      (settled) => {
        if (!settled) return
        stop()
        const shown = options.chain.value?.$el
        if (shown instanceof Element) shown.scrollIntoView({ block: 'nearest' })
      },
      { flush: 'post' },
    )
  }

  const restoring = ref((point?.scroll ?? 0) > 0)
  const holding = computed(() => restoring.value && options.read())

  function linksTo(opened: string, area?: 'lead' | 'content') {
    const within = area ? `.drawer-frame-${area} ` : ''
    const selector = `${within}[data-open-reference="${CSS.escape(opened)}"]`
    return [...(options.frame.value?.$el?.querySelectorAll<HTMLElement>(selector) ?? [])]
  }

  function openingLink(opened: string): InspectorReturn['source'] {
    const link = document.activeElement?.closest<HTMLElement>('[data-open-reference]')
    if (link?.dataset.openReference !== opened) return undefined
    const area = link.closest('.drawer-frame-content') ? 'content' : 'lead'
    const index = linksTo(opened, area).indexOf(link)
    return index >= 0 ? { area, index } : undefined
  }

  function capture(opened: string): InspectorReturn {
    const chain = options.chain.value
    return {
      reference: card.reference,
      section: options.section.value,
      scroll: options.frame.value?.position() ?? 0,
      relations: { ...relationsOpened.value },
      opened,
      source: openingLink(opened),
      chain: chain ? { ...chain.view(), scope: options.scope.value } : null,
    }
  }

  async function apply(at: InspectorReturn) {
    try {
      await nextTick()
      const chain = options.chain.value
      if (at.chain && chain) await chain.restore(at.chain)
      const source =
        at.section === 'analytics'
          ? options.frame.value?.$el?.querySelector<HTMLElement>(
              `[data-card-analytics="${CSS.escape(at.opened)}"]`,
            )
          : at.source && linksTo(at.opened, at.source.area)[at.source.index]
      const row = source ?? (chain ? await chain.reveal(at.opened) : null) ?? linksTo(at.opened)[0]
      options.frame.value?.restore(at.scroll)
      if (!row) return
      row.focus({ preventScroll: true })
      row.scrollIntoView({ block: 'nearest' })
    } finally {
      restoring.value = false
    }
  }

  if (point) {
    let applied = false
    let shownEarly = false
    let movedOn = false
    // What the reader did, and not where the card stands: a chain arriving above what is on
    // screen moves the scroller by itself, because the browser keeps that in view.
    useEventListener(
      window,
      ['keydown', 'pointerdown', 'wheel'],
      () => {
        movedOn = shownEarly
      },
      { capture: true, passive: true },
    )
    const { start, stop } = useTimeoutFn(
      () => {
        options.frame.value?.restore(point.scroll)
        shownEarly = true
        restoring.value = false
      },
      HOLD_MS,
      { immediate: false },
    )
    watch(
      options.read,
      (read) => {
        if (read && !applied) start()
      },
      { flush: 'post', immediate: true },
    )
    watch(
      options.settled,
      (settled) => {
        if (!settled || applied) return
        applied = true
        stop()
        if (!movedOn) void apply(point)
      },
      { flush: 'post', immediate: true },
    )
  }

  return { capture, holding, relationsOpened, rememberAnalytics }
}
