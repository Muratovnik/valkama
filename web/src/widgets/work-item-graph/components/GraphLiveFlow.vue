<script setup lang="ts">
/**
 * Work going on, running along its lines: dots that travel each line it touches from the
 * line's source toward its target, the way the arrow points, on a lattice laid along the line
 * (`graphLiveFlow`).
 *
 * The dots are one layer the camera carries over every card and line (`GraphField`'s `pane`),
 * and each moves only by its `transform` and its `opacity`, which the browser runs off the
 * page's thread. A moving layer is taken to cover the whole field, so whatever is painted after
 * it gets a layer of its own: painted last, nothing on the field does.
 *
 * Their size, speed and spacing hold on the screen at the step of the zoom the live marks take,
 * as the camera last came to rest (`useGraphCameraRest`), and only the cells of a line in sight
 * then, and one beside them, carry a dot, the dots in sight together no more than a budget
 * (`flowStrideOf`). While the camera moves, every dot stands where it is and moves and zooms
 * with the field: a running dot costs the page's thread a little at every frame the camera
 * moves, and the whole space's dots ran a pan's frames late. Once it rests, the dots run on;
 * a dot whose cell stays in sight keeps running where it is, and a dot a pan brings in starts
 * in step with the dots of its line, so the line flows on without a seam. Where the camera
 * rested out past the zoom at which a block's fill says work going on, no dot is drawn: a line
 * there is too short to run along and a dot reads as a card at work, which the fill says.
 *
 * The layer is `data-live-flow`, and each dot in it `data-flow-line`, naming the line it runs
 * along by the id Vue Flow writes on that line (`data-id`), and `data-flow-cell`, its cell's
 * number from the line's source.
 *
 * Where the reader asks for less motion, no dot moves: each stands in the middle of its cell,
 * so the line still says work goes on along it.
 */
import { computed, onBeforeUnmount, shallowRef, useTemplateRef, watch } from 'vue'

import { usePreferredReducedMotion } from '@vueuse/core'

import { useGraphCameraRest } from '@/widgets/work-item-graph/composables/useGraphCameraRest.ts'
import type { GraphLiveLine } from '@/widgets/work-item-graph/composables/useGraphFlowElements.ts'
import {
  FLOW_DOT,
  FLOW_RINGED,
  flowCellsOf,
  flowRunOf,
  flowStillOf,
  flowStrideOf,
  phaseOf,
} from '@/widgets/work-item-graph/utils/graphLiveFlow.ts'

const { lines } = defineProps<{
  /** The lines work going on runs along. */
  lines: readonly GraphLiveLine[]
}>()

const { far, moving, rest } = useGraphCameraRest()
const scale = computed(() => rest.value.scale)
watch(moving, (held) => hold(held))
const motion = usePreferredReducedMotion()
const still = computed(() => motion.value === 'reduce')

/** A line's dots as drawn: its cells, and where each stands when none may move. */
interface DrawnLine {
  cells: number[]
  id: string
  places: string[]
  points: GraphLiveLine['points']
}

/** The dots drawn as the camera last rested, and how many spacings apart they run. */
const drawn = shallowRef<{ lines: DrawnLine[]; stride: number }>({ lines: [], stride: 1 })
watch(
  [() => lines, rest, still, far],
  () => {
    const { sight } = rest.value
    const cellsAt = (stride: number) =>
      lines.map((line) => (far.value ? [] : flowCellsOf(line.points, scale.value, stride, sight)))
    const stride = flowStrideOf(
      (step) => cellsAt(step).reduce((sum, cells) => sum + cells.length, 0),
      drawn.value.stride,
    )
    const cells = cellsAt(stride)
    drawn.value = {
      stride,
      lines: lines.flatMap((line, index) => {
        const own = cells[index] ?? []
        const places = still.value ? flowStillOf(line.points, scale.value, stride, own) : []
        return own.length > 0 ? [{ cells: own, id: line.id, places, points: line.points }] : []
      }),
    }
  },
  { immediate: true },
)

/** A dot's width in the field's units, its ring that parts it from its line included. */
const dotSize = computed(() => `${FLOW_DOT * FLOW_RINGED * scale.value}px`)

const layer = useTemplateRef<HTMLElement>('layer')

/** What runs on each dot now, by its line and cell, so a dot nothing changed keeps running. */
interface Running {
  animation: Animation
  dot: HTMLElement
  points: GraphLiveLine['points']
  scale: number
  stride: number
}
const running = new Map<string, Running>()
const keyOf = (line: string, cell: number) => `${line}#${cell}`

/** Stand every dot where it is, or let every dot run on. */
function hold(held: boolean) {
  for (const { animation } of running.values()) {
    if (held) animation.pause()
    else animation.play()
  }
}

function stop(key: string) {
  running.get(key)?.animation.cancel()
  running.delete(key)
}

/** How far into its pass each line's lattice runs now, read off a dot of it before anything is started again. */
function progressByLine() {
  const progress = new Map<string, number>()
  for (const [key, { animation }] of running) {
    const line = key.slice(0, key.lastIndexOf('#'))
    const now = animation.effect?.getComputedTiming().progress
    if (typeof now === 'number' && !progress.has(line)) progress.set(line, now)
  }
  return progress
}

/** Start the dot of the line's cell `cell`, `progress` of a pass in, as every dot of its line stands. */
function start(dot: HTMLElement, line: DrawnLine, cell: number, progress: number) {
  const key = keyOf(line.id, cell)
  const { stride } = drawn.value
  stop(key)
  const flow = flowRunOf(line.points, scale.value, stride, cell)
  if (!flow || typeof dot.animate !== 'function') return
  const animation = dot.animate(flow.keyframes, {
    duration: flow.duration,
    easing: 'linear',
    iterations: Infinity,
  })
  animation.currentTime = progress * flow.duration
  running.set(key, { animation, dot, points: line.points, scale: scale.value, stride })
  if (moving.value) animation.pause()
}

/** Whether the dot runs as it must already: on the same element, route, scale and stride. */
function runsAlready(key: string, dot: HTMLElement, line: DrawnLine) {
  const held = running.get(key)
  return (
    held?.dot === dot &&
    held.points === line.points &&
    held.scale === scale.value &&
    held.stride === drawn.value.stride
  )
}

function run() {
  const root = layer.value
  const kept = new Set<string>()
  if (root && !still.value) {
    const progress = progressByLine()
    const byId = new Map(drawn.value.lines.map((line) => [line.id, line]))
    for (const dot of root.querySelectorAll<HTMLElement>('[data-flow-line]')) {
      const line = byId.get(dot.dataset.flowLine ?? '')
      const cell = Number(dot.dataset.flowCell)
      if (!line || !Number.isInteger(cell)) continue
      const key = keyOf(line.id, cell)
      kept.add(key)
      if (!runsAlready(key, dot, line))
        start(dot, line, cell, progress.get(line.id) ?? phaseOf(line.id))
    }
  }
  for (const key of running.keys()) if (!kept.has(key)) stop(key)
}

/** Where a still dot stands; a running one stands where its run puts it. */
function placeOf(line: DrawnLine, index: number) {
  return still.value ? line.places[index] : undefined
}

watch([drawn, layer], run, { flush: 'post' })
onBeforeUnmount(() => {
  for (const key of running.keys()) stop(key)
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
      v-for="line in drawn.lines"
      :key="line.id"
    >
      <span
        v-for="(cell, index) in line.cells"
        :key="cell"
        class="graph-live-flow-dot"
        :data-flow-line="line.id"
        :data-flow-cell="cell"
        :style="{ transform: placeOf(line, index) }"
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
