/**
 * How many of the field's units a live mark's pixel is at the camera's zoom
 * (`liveMarkScaleAt`), handed from the view that holds the camera to each card it draws.
 *
 * It goes round the flow rather than through it, as the far dash does
 * (`useGraphFarDash`): a prop in the flow's node slot re-rendered the library's wrapper of
 * every node at each change. Read here, it re-renders only the cards that read it, and only
 * a card with live work on it reads it.
 */
import { computed, inject, provide, shallowRef } from 'vue'
import type { InjectionKey, Ref } from 'vue'

import { useVueFlow } from '@vue-flow/core'

import { liveMarkScaleAt } from '@/widgets/work-item-graph/utils/graphLiveWork.ts'

const LIVE_SCALE: InjectionKey<Readonly<Ref<number>>> = Symbol('graph-live-scale')

/** Hand the live marks' scale, at the zoom of the flow `flowId`, to every card under this component. */
export function provideGraphLiveScale(flowId: string) {
  const { viewport } = useVueFlow({ id: flowId })
  provide(
    LIVE_SCALE,
    computed(() => liveMarkScaleAt(viewport.value.zoom)),
  )
}

/** The live marks' scale the view hands down; the field's own size outside a view that hands one. */
export function useGraphLiveScale(): Readonly<Ref<number>> {
  return inject(LIVE_SCALE, () => shallowRef(1), true)
}
