/**
 * How many of the field's units a live mark's pixel is at the camera's zoom
 * (`liveMarkScaleAt`), and whether a block's fill says work going on there (`workFillsAt`),
 * handed from the view that holds the camera to each card it draws.
 *
 * They go round the flow rather than through it, as the far dash does
 * (`useGraphFarDash`): a prop in the flow's node slot re-rendered the library's wrapper of
 * every node at each change. Read here, each re-renders only the cards that read it: the
 * scale only a card with live work on it, the fill only a block in the hue of work under way
 * or one with work going on, and the key that names the muted fill (`GraphLegend`); the fill
 * changes once, where the camera crosses its zoom.
 */
import { computed, inject, provide, shallowRef } from 'vue'
import type { InjectionKey, Ref } from 'vue'

import { useVueFlow } from '@vue-flow/core'

import { liveMarkScaleAt, workFillsAt } from '@/widgets/work-item-graph/utils/graphLiveWork.ts'

const LIVE_SCALE: InjectionKey<Readonly<Ref<number>>> = Symbol('graph-live-scale')
const WORK_FILLS: InjectionKey<Readonly<Ref<boolean>>> = Symbol('graph-work-fills')

/**
 * Hand the live marks' scale, and whether a block's fill says work going on, at the zoom of
 * the flow `flowId`, to every card under this component.
 */
export function provideGraphLiveScale(flowId: string) {
  const { viewport } = useVueFlow({ id: flowId })
  provide(
    LIVE_SCALE,
    computed(() => liveMarkScaleAt(viewport.value.zoom)),
  )
  provide(
    WORK_FILLS,
    computed(() => workFillsAt(viewport.value.zoom)),
  )
}

/** The live marks' scale the view hands down; the field's own size outside a view that hands one. */
export function useGraphLiveScale(): Readonly<Ref<number>> {
  return inject(LIVE_SCALE, () => shallowRef(1), true)
}

/** Whether a block's fill says work going on at the view's zoom; never outside a view that hands it. */
export function useGraphWorkFills(): Readonly<Ref<boolean>> {
  return inject(WORK_FILLS, () => shallowRef(false), true)
}
