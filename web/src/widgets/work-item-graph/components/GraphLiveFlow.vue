<script setup lang="ts">
/**
 * Work going on, running along its lines: dots that travel each line it touches from the
 * line's source to its target, the way the arrow points (`graphLiveFlow`).
 *
 * The dots are one layer the camera carries over every card and line (`GraphField`'s `pane`),
 * and each moves only by its `transform` and its `opacity`, which the browser runs off the
 * page's thread. A moving layer is taken to cover the whole field, so whatever is painted after
 * it gets a layer of its own: painted last, nothing on the field does.
 *
 * Their size, speed and spacing hold on the screen at the step of the zoom the live marks take,
 * as the camera last came to rest (`useGraphCameraRest`), and only a line in sight then carries
 * any, the lines in sight together no more than a budget (`flowCountsOf`). While the camera
 * moves, every dot stands where it is and moves and zooms with the field: a running dot costs
 * the page's thread a little at every frame the camera moves, and the whole space's dots ran a
 * pan's frames late. Once it rests, the dots run on, and a line whose dots the zoom changed runs
 * them again from where its first one stood, so a zoom does not throw them back to the line's
 * start.
 *
 * The layer is `data-live-flow`, and each dot in it `data-flow-line`, naming the line it runs
 * along by the id Vue Flow writes on that line (`data-id`).
 *
 * Where the reader asks for less motion, no dot moves: each stands in the middle of its share
 * of the line, so the line still says work goes on along it.
 */
import { computed, onBeforeUnmount, useTemplateRef, watch } from 'vue'

import { usePreferredReducedMotion } from '@vueuse/core'

import { useGraphCameraRest } from '@/widgets/work-item-graph/composables/useGraphCameraRest.ts'
import type { GraphLiveLine } from '@/widgets/work-item-graph/composables/useGraphFlowElements.ts'
import {
  FLOW_DOT,
  FLOW_RINGED,
  flowCountsOf,
  flowRunOf,
  flowStillOf,
  phaseOf,
} from '@/widgets/work-item-graph/utils/graphLiveFlow.ts'
import { inSight } from '@/widgets/work-item-graph/utils/graphSight.ts'

const { lines } = defineProps<{
  /** The lines work going on runs along, in sight. */
  lines: readonly GraphLiveLine[]
}>()

const { moving, rest } = useGraphCameraRest()
const scale = computed(() => rest.value.scale)
watch(moving, (held) => hold(held))
const motion = usePreferredReducedMotion()
const still = computed(() => motion.value === 'reduce')

/** Each line's dots in sight: how many run along it, or where each stands when none may move. */
const drawn = computed(() => {
  const inView = lines.filter((line) => inSight(line.points, rest.value.sight))
  const counts = flowCountsOf(
    inView.map((line) => line.points),
    scale.value,
  )
  return inView.flatMap((line, index) => {
    const given = counts[index] ?? 0
    const places = still.value ? flowStillOf(line.points, scale.value, given) : []
    const count = still.value ? places.length : given
    return count > 0 ? [{ count, id: line.id, points: line.points, places }] : []
  })
})

/** A dot's width in the field's units, its ring that parts it from its line included. */
const dotSize = computed(() => `${FLOW_DOT * FLOW_RINGED * scale.value}px`)

const layer = useTemplateRef<HTMLElement>('layer')

/** What runs along each line now, so a line nothing changed keeps its dots running. */
interface Running {
  animations: Animation[]
  dots: HTMLElement[]
  points: GraphLiveLine['points']
  scale: number
}
const running = new Map<string, Running>()

/** Stand every dot where it is, or let every dot run on. */
function hold(held: boolean) {
  for (const { animations } of running.values())
    for (const animation of animations) {
      if (held) animation.pause()
      else animation.play()
    }
}

function stop(id: string) {
  for (const animation of running.get(id)?.animations ?? []) animation.cancel()
  running.delete(id)
}

/** Where the line's first dot stands in its pass, so dots that run again carry on from there. */
function carriedPhase(id: string): number {
  return running.get(id)?.animations[0]?.effect?.getComputedTiming().progress ?? phaseOf(id)
}

/** Each line's dots as the layer holds them now, by the line they run along. */
function dotsByLine(root: HTMLElement) {
  const dotsOf = new Map<string, HTMLElement[]>()
  for (const dot of root.querySelectorAll<HTMLElement>('[data-flow-line]')) {
    const id = dot.dataset.flowLine ?? ''
    dotsOf.set(id, [...(dotsOf.get(id) ?? []), dot])
  }
  return dotsOf
}

/** Whether the line's dots run as they must already: the same route, scale and dots. */
function runsAlready(line: GraphLiveLine, dots: readonly HTMLElement[]) {
  const held = running.get(line.id)
  return (
    held?.points === line.points &&
    held.scale === scale.value &&
    held.dots.length === dots.length &&
    held.dots.every((dot, index) => dot === dots[index])
  )
}

/** Start the line's dots, carrying on from where its first one stood. */
function start(line: GraphLiveLine, dots: HTMLElement[]) {
  const flow = flowRunOf(line.points, scale.value, carriedPhase(line.id), dots.length)
  stop(line.id)
  if (!flow || dots.some((dot) => typeof dot.animate !== 'function')) return
  const animations = dots.map((dot, index) =>
    dot.animate(flow.keyframes, {
      delay: flow.delays[index] ?? 0,
      duration: flow.duration,
      easing: 'linear',
      iterations: Infinity,
    }),
  )
  running.set(line.id, { animations, dots, points: line.points, scale: scale.value })
  if (moving.value) for (const animation of animations) animation.pause()
}

function run() {
  const root = layer.value
  const kept = new Set<string>()
  if (root && !still.value) {
    const dotsOf = dotsByLine(root)
    for (const line of drawn.value) {
      const dots = dotsOf.get(line.id) ?? []
      kept.add(line.id)
      if (!runsAlready(line, dots)) start(line, dots)
    }
  }
  for (const id of running.keys()) if (!kept.has(id)) stop(id)
}

/** Where a still dot stands; a running one stands where its run puts it. */
function placeOf(places: readonly string[], dot: number) {
  return still.value ? places[dot - 1] : undefined
}

watch([drawn, layer], run, { flush: 'post' })
onBeforeUnmount(() => {
  for (const id of running.keys()) stop(id)
})
</script>

<template>
  <div
    ref="layer"
    class="graph-live-flow"
    aria-hidden="true"
    :class="{ still }"
    :style="{ '--graph-flow-dot': dotSize }"
    data-live-flow
  >
    <template
      v-for="line in drawn"
      :key="line.id"
    >
      <span
        v-for="dot in line.count"
        :key="dot"
        class="graph-live-flow-dot"
        :data-flow-line="line.id"
        :style="{ transform: placeOf(line.places, dot) }"
      />
    </template>
  </div>
</template>

<style scoped>
/* Over everything the camera carries: the cards stand at zero, the frames below it. The dot's
   width, its ring included, is written over from `FLOW_DOT` at the zoom's step. */
.graph-live-flow {
  --graph-flow-dot: 9px;

  position: absolute;
  top: 0;
  left: 0;
  z-index: 1;
  pointer-events: none;
}

/* A dot in the hue of work under way, ringed in the field's ground so it reads apart from
   the live line under it, drawn in the same hue: the ring is a sixth of its width each side.
   Its centre stands where its transform puts it; until its run starts it shows nothing. */
.graph-live-flow-dot {
  position: absolute;
  top: calc(var(--graph-flow-dot) / -2);
  left: calc(var(--graph-flow-dot) / -2);
  box-sizing: border-box;
  width: var(--graph-flow-dot);
  height: var(--graph-flow-dot);
  border-width: calc(var(--graph-flow-dot) / 6);
  background: var(--graph-arrow-live, var(--color-info));
  border-color: var(--graph-flow-ground, var(--color-surface-recess));
  border-style: solid;
  border-radius: 50%;
  opacity: 0;

  .still & {
    opacity: 1;
  }
}

/* A forced palette does not reach a drawn dot: it takes the colour the palette keeps for what
   is picked out, as its line does (`GraphField`), ringed in the palette's ground. */
@media (forced-colors: active) {
  .graph-live-flow {
    --graph-flow-ground: Canvas;
  }

  .graph-live-flow-dot {
    forced-color-adjust: none;
  }
}
</style>
