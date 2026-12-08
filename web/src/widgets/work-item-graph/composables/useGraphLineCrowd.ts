/**
 * The drawn lines as a crowd a line's chevron asks whether another line runs near it, or
 * another line's chevron stands beside it (`lineCrowdOf`), with the card in hand whose lines
 * keep every chevron, handed from the view that lays the field out to each line it draws. The
 * crowd is filed again only when the layout changes, not as the camera moves or a card is
 * chosen.
 */
import { computed, inject, provide, shallowRef, toValue } from 'vue'
import type { InjectionKey, MaybeRefOrGetter, Ref } from 'vue'

import type { RoutedEdge } from '@/widgets/work-item-graph/utils/graphLayout.ts'
import { lineCrowdOf } from '@/widgets/work-item-graph/utils/graphLineReach.ts'
import type { LineCrowd } from '@/widgets/work-item-graph/utils/graphLineReach.ts'

/** The lines as a crowd, and the card in hand (`useGraphProjection`). */
export interface GraphLineCrowd {
  chosen: Readonly<Ref<string | null>>
  crowd: Readonly<Ref<LineCrowd>>
}

const LINE_CROWD: InjectionKey<GraphLineCrowd> = Symbol('graph-line-crowd')

/** No line near any point: what a line drawn outside a view that hands a crowd asks. */
const NO_CROWD: LineCrowd = { clearOf: () => true, runsNear: () => [] }

/** Hand the crowd of the lines `edges`, and the card in hand `chosen`, to every line under this component. */
export function provideGraphLineCrowd(
  edges: MaybeRefOrGetter<readonly RoutedEdge[] | undefined>,
  chosen: Readonly<Ref<string | null>>,
) {
  provide(LINE_CROWD, {
    chosen,
    crowd: computed(() => lineCrowdOf(toValue(edges) ?? [])),
  })
}

/** The crowd of the lines the view hands down, and its card in hand; an empty one, and none in hand, outside a view that hands one. */
export function useGraphLineCrowd(): GraphLineCrowd {
  return inject(LINE_CROWD, () => ({ chosen: shallowRef(null), crowd: shallowRef(NO_CROWD) }), true)
}
