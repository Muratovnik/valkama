/**
 * The dash a context line takes far out (`farDashAt`): stepped as the camera comes to rest
 * (`movingFarDash`), and handed from the view that holds the camera to each line it draws.
 *
 * It goes round the flow rather than through it. Passed as a prop in the flow's edge slot,
 * every step of that dash re-rendered the library's wrapper of every line, a block's too:
 * about a tenth of a second on a large space at each halving of the zoom. Read here, it
 * re-renders only the lines that read it, a context line far out.
 */
import { computed, inject, onScopeDispose, provide, shallowRef, watch } from 'vue'
import type { InjectionKey, Ref } from 'vue'

import { movingFarDash } from '@/widgets/work-item-graph/utils/graphEdgeRoute.ts'

const FAR_DASH: InjectionKey<Readonly<Ref<number | undefined>>> = Symbol('graph-far-dash')

/**
 * How long the zoom stays put before the camera counts as resting: as long as Vue Flow's
 * wheel waits before it ends a gesture.
 */
const REST_MS = 150

/** The far dash at the camera's `zoom`, stepped only once the zoom has stayed put `REST_MS`. */
export function useRestingFarDash(zoom: () => number): Readonly<Ref<number | undefined>> {
  const restingZoom = shallowRef(zoom())
  let rest: ReturnType<typeof setTimeout> | undefined
  watch(zoom, (now) => {
    clearTimeout(rest)
    rest = setTimeout(() => {
      restingZoom.value = now
    }, REST_MS)
  })
  onScopeDispose(() => clearTimeout(rest))
  return computed<number | undefined>((last) => movingFarDash(zoom(), restingZoom.value, last))
}

/** Hand the camera's far dash to every line under this component. */
export function provideGraphFarDash(farDash: Readonly<Ref<number | undefined>>) {
  provide(FAR_DASH, farDash)
}

/** The far dash the view hands down; none outside a view that hands one. */
export function useGraphFarDash(): Readonly<Ref<number | undefined>> {
  return inject(FAR_DASH, () => shallowRef<number>(), true)
}
