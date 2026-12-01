/**
 * The drawn lines as a crowd a line's chevron asks whether another line runs near it
 * (`lineCrowdOf`), handed from the view that lays the field out to each line it draws. It is
 * filed again only when the layout changes, not as the camera moves or a card is chosen.
 */
import { computed, inject, provide, shallowRef, toValue } from 'vue'
import type { InjectionKey, MaybeRefOrGetter, Ref } from 'vue'

import type { RoutedEdge } from '@/widgets/work-item-graph/utils/graphLayout.ts'
import { lineCrowdOf } from '@/widgets/work-item-graph/utils/graphLineReach.ts'
import type { LineCrowd } from '@/widgets/work-item-graph/utils/graphLineReach.ts'

const LINE_CROWD: InjectionKey<Readonly<Ref<LineCrowd>>> = Symbol('graph-line-crowd')

/** No line near any point: what a line drawn outside a view that hands a crowd asks. */
const NO_CROWD: LineCrowd = { clearOf: () => true }

/** Hand the crowd of the lines `edges` to every line under this component. */
export function provideGraphLineCrowd(edges: MaybeRefOrGetter<readonly RoutedEdge[] | undefined>) {
  provide(
    LINE_CROWD,
    computed(() => lineCrowdOf(toValue(edges) ?? [])),
  )
}

/** The crowd of the lines the view hands down; an empty one outside a view that hands one. */
export function useGraphLineCrowd(): Readonly<Ref<LineCrowd>> {
  return inject(LINE_CROWD, () => shallowRef(NO_CROWD), true)
}
