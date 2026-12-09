/**
 * The camera as it last came to rest: its zoom, the live marks' scale there
 * (`liveMarkScaleAt`), the part of the field in sight (`sightOf`) and whether it stood out where
 * a block's fill says work going on (`workFillsAt`); whether it moves now; and whether the marks
 * along the lines are held back as too far out: from the moment the camera crosses that zoom on
 * its way out, and until it rests nearer in, even when a wheel turns back in before then. Handed from the view that holds the camera to what
 * the field draws by them: the dots of work going on (`GraphLiveFlow`), the chevrons along each
 * line (`GraphEdge`) and the key's words for them (`GraphLegend`).
 *
 * Both are drawn again only once the camera rests, not at each step a wheel or a pan crosses:
 * the dots drawn again at every step tripled the page's work through a zoom, and a line's
 * chevrons follow the part in sight. The camera rests once it has stood still for
 * `CAMERA_SETTLES`, whatever moved it: Vue Flow says when a hand's move ends, but not when its
 * own does, nor that a press moved nothing. A view that changes its size rests where it stands.
 */
import { computed, inject, onScopeDispose, provide, shallowRef, watch } from 'vue'
import type { InjectionKey, Ref } from 'vue'

import { useVueFlow } from '@vue-flow/core'

import { liveMarkScaleAt, workFillsAt } from '@/widgets/work-item-graph/utils/graphLiveWork.ts'
import { sightOf } from '@/widgets/work-item-graph/utils/graphSight.ts'
import type { Box } from '@/widgets/work-item-graph/utils/graphWalk.ts'

/** How long the camera stands still before it rests, in milliseconds: a wheel's turns come closer. */
const CAMERA_SETTLES = 200

/** Where the camera last came to rest. */
export interface CameraRest {
  /**
   * Whether it stood out where a block's fill says work going on: there a line is too short
   * to read its way and a dot reads as a card at work, so neither dots nor chevrons are drawn.
   */
  far: boolean
  /** How many of the field's units a pixel on the screen is, at the live marks' step of the zoom. */
  scale: number
  /** The part of the field in sight; null before the view has a size. */
  sight: Box | null
  /** The zoom it rested at. */
  zoom: number
}

interface CameraRestState {
  /**
   * Whether the marks along the lines are held back as too far out: the camera rested out
   * where a block's fill says work going on, or crossed out to there since it last rested, so
   * no mark is drawn past that zoom even while a wheel turns, and none comes back before the
   * camera rests nearer in, where it would stand at the last rest's size and place.
   */
  far: Readonly<Ref<boolean>>
  /** Whether the camera moves now, from its first step until it rests. */
  moving: Readonly<Ref<boolean>>
  rest: Readonly<Ref<CameraRest>>
}

const CAMERA_REST: InjectionKey<CameraRestState> = Symbol('graph-camera-rest')

/** Hand where the camera of the flow `flowId` last came to rest to everything under this component. */
export function provideGraphCameraRest(flowId: string) {
  const { dimensions, viewport } = useVueFlow({ id: flowId })
  const now = (): CameraRest => ({
    far: workFillsAt(viewport.value.zoom),
    scale: liveMarkScaleAt(viewport.value.zoom),
    sight: sightOf(viewport.value, dimensions.value),
    zoom: viewport.value.zoom,
  })
  const rest = shallowRef(now())
  const moving = shallowRef(false)
  /** Whether the camera crossed out to where a block fills since it last rested. */
  const crossed = shallowRef(false)
  let settling: ReturnType<typeof setTimeout> | undefined
  watch(viewport, () => {
    moving.value = true
    clearTimeout(settling)
    settling = setTimeout(() => {
      settling = undefined
      moving.value = false
      crossed.value = false
      rest.value = now()
    }, CAMERA_SETTLES)
  })
  // Watched as a yes or no, so a wheel's steps on either side of that zoom wake nothing.
  watch(
    () => workFillsAt(viewport.value.zoom),
    (out) => {
      if (out) crossed.value = true
    },
  )
  watch(dimensions, () => {
    if (!moving.value) rest.value = now()
  })
  onScopeDispose(() => clearTimeout(settling))
  const far = computed(() => rest.value.far || crossed.value)
  provide(CAMERA_REST, { far, moving, rest })
}

/** Where the camera the view hands down last came to rest; the field's own size and all of it outside one. */
export function useGraphCameraRest(): CameraRestState {
  return inject(
    CAMERA_REST,
    () => ({
      far: shallowRef(false),
      moving: shallowRef(false),
      rest: shallowRef<CameraRest>({ far: false, scale: 1, sight: null, zoom: 1 }),
    }),
    true,
  )
}
