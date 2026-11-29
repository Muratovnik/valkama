/**
 * The dash a context line takes far out (`farDashAt`), handed from the view that holds the
 * camera to each line it draws.
 *
 * It goes round the flow rather than through it. Passed as a prop in the flow's edge slot,
 * every step of that dash re-rendered the library's wrapper of every line, a block's too:
 * about a tenth of a second on a large space at each halving of the zoom. Read here, it
 * re-renders only the lines that read it, a context line far out.
 */
import { inject, provide, shallowRef } from 'vue'
import type { InjectionKey, Ref } from 'vue'

const FAR_DASH: InjectionKey<Readonly<Ref<number | undefined>>> = Symbol('graph-far-dash')

/** Hand the camera's far dash to every line under this component. */
export function provideGraphFarDash(farDash: Readonly<Ref<number | undefined>>) {
  provide(FAR_DASH, farDash)
}

/** The far dash the view hands down; none outside a view that hands one. */
export function useGraphFarDash(): Readonly<Ref<number | undefined>> {
  return inject(FAR_DASH, () => shallowRef<number>(), true)
}
