/**
 * What a person does with a card or a goal from the field itself: the menu, open at a place
 * (`useGraphMenu`), and the link it starts (`useGraphLinkPick`), put together with what the field
 * draws. The view hands down what it draws and takes back what to show.
 *
 * A card whose menu is open keeps its lineage lit, though the focus is in the menu, and the focus
 * coming back to it keeps it so.
 */
import { computed, watch } from 'vue'
import type { Ref } from 'vue'

import { useEventListener } from '@vueuse/core'

import { useGraphLinkPick } from '@/widgets/work-item-graph/composables/useGraphLinkPick.ts'
import type { LinkVerb } from '@/widgets/work-item-graph/composables/useGraphLinkPick.ts'
import { useGraphMenu } from '@/widgets/work-item-graph/composables/useGraphMenu.ts'
import type { GraphMenuTarget } from '@/widgets/work-item-graph/composables/useGraphMenu.ts'
import { chainHolders } from '@/widgets/work-item-graph/utils/chainHolders.ts'
import type { ChainFromCard } from '@/widgets/work-item-graph/utils/chainHolders.ts'
import type { GraphFocusEvent } from '@/widgets/work-item-graph/utils/graphFocus.ts'
import type { PlacedFrame, PlacedNode } from '@/widgets/work-item-graph/utils/graphGeometry.ts'
import type { GraphLayout } from '@/widgets/work-item-graph/utils/graphLayout.ts'
import { endBox } from '@/widgets/work-item-graph/utils/graphLineReach.ts'

import type { PlanningEdge, WorkItemBrief } from '@/shared/api/planningModel.ts'

interface ActionsInput {
  canvas: Readonly<Ref<HTMLElement | null>>
  cards: Readonly<Ref<ReadonlyMap<string, PlacedNode>>>
  frames: Readonly<Ref<ReadonlyMap<string, PlacedFrame>>>
  overview: Readonly<Ref<boolean>>
  placed: Readonly<Ref<GraphLayout | null>>
  briefOf: (id: string) => WorkItemBrief | undefined
  focus: (event: Extract<GraphFocusEvent, { type: 'blur' | 'focus' }>) => void
  /** The space's links and items, whatever the field is narrowed to. */
  links: () => readonly PlanningEdge[]
  /** The root of the chain the field is narrowed to. */
  root: () => string | null
  spaceItems: () => readonly WorkItemBrief[]
  /** Whether this store is written here; the chain of an item is read from it alone too. */
  writable: () => boolean
}

export function useGraphActions(input: ActionsInput) {
  const here = computed(() => new Set(input.spaceItems().map((item) => item.work_item_id)))
  const pick = useGraphLinkPick({ edges: input.links, here: (id) => here.value.has(id) })
  const menu = useGraphMenu({
    canvas: input.canvas,
    drawn: ({ frame, id }: GraphMenuTarget) =>
      input.briefOf(id) !== undefined && (frame ? input.frames : input.cards).value.has(id),
    held: () => pick.ask.value !== null,
  })

  /** What the open menu is about and what it offers. */
  const shown = computed(() => {
    const target = menu.open.value
    const item = target && input.briefOf(target.id)
    if (!target || !item) return null
    const ours = input.writable() && here.value.has(target.id)
    const frame = target.frame ? input.frames.value.get(target.id) : undefined
    return {
      at: target.at,
      chains: ours
        ? chainHolders(target.id, input.spaceItems(), input.links()).filter(
            (holder) => holder.reference !== input.briefOf(input.root() ?? '')?.reference,
          )
        : [],
      folded: frame?.foldable ? frame.folded : null,
      item,
      writable: ours,
    }
  })

  /** Where the «…» stands: at the corner of what is in hand, while its words can be read. */
  const sign = computed(() => {
    const target = input.overview.value || pick.ask.value ? null : menu.signAt.value
    const box = target && input.placed.value ? endBox(input.placed.value, target.id) : null
    const reference = target ? input.briefOf(target.id)?.reference : undefined
    return target && box && reference
      ? { box, expanded: menu.isOn(target.id), reference, target }
      : null
  })

  watch(menu.open, (now, was) => {
    if (was && !was.frame && was.id !== now?.id) {
      const held = document.activeElement?.closest<HTMLElement>('[data-walk-target]')
      if (held?.dataset.walkTarget !== was.id) input.focus({ type: 'blur', id: was.id })
    }
    if (now && !now.frame) input.focus({ type: 'focus', id: now.id })
  })

  useEventListener(
    () => (pick.ask.value ? window : null),
    'keydown',
    (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.isComposing) return
      event.preventDefault()
      event.stopPropagation()
      pick.leave()
    },
    { capture: true },
  )

  /** The chain with this root, as the card the menu is open on asks for it. */
  function chainFrom(root: string): ChainFromCard | null {
    const item = shown.value?.item
    if (!item) return null
    const parent = item.parent_id === null ? undefined : input.briefOf(item.parent_id)
    return {
      root,
      branch: root === item.reference ? null : (parent?.reference ?? ''),
      card: item.work_item_id,
      closed: !item.open,
    }
  }

  return {
    ask: pick.ask,
    chainFrom,
    /** While a link is asked for, a press on an item chooses it: true when it took the press. */
    chooses(id: string): boolean {
      const item = input.briefOf(id)
      if (!pick.ask.value || !item) return false
      void pick.choose({ id, reference: item.reference })
      return true
    },
    closeMenu: menu.close,
    leaveLink: pick.leave,
    menu: shown,
    menuOn: menu.isOn,
    openMenu: menu.openUnder,
    refuses: pick.refuses,
    sign,
    startLink(verb: LinkVerb) {
      const item = shown.value?.item
      if (item) pick.start({ id: item.work_item_id, reference: item.reference }, verb)
    },
  }
}
