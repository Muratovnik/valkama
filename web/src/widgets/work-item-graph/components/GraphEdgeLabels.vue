<script setup lang="ts">
/**
 * The labels at the field's edge for the lines of the task in hand, where each runs out of
 * sight (`graphEdgeLabels`): the far task's number beside an arrow that points off the edge,
 * and «+N» for several that stand together. The task in hand is the host's to say: the one the
 * keyboard stands on, else the one open in the side panel. A pointer passing over the field
 * brings none.
 *
 * They stand over the field and outside the drawing the camera moves, so a move of the camera
 * restyles these few labels and nothing else on the field. The camera is read once a frame at
 * most, and only while the task in hand has a drawn line: with none, nothing here reads it.
 * Nothing moves at rest, and a label appears, moves and goes at once.
 *
 * A label is a button. A press of the pointer brings its task into sight, as a press on its
 * line does, and leaves the focus where it was: the label never takes it from the pointer.
 * Enter or Space brings it into sight and takes the focus to it, as an arrow key would, so the
 * keyboard follows the link and the task it reaches shows its own labels. «+N» opens the list
 * of the tasks it holds, by number and title; a choice there brings that task into sight and
 * takes the focus to it, however it was chosen, since the list held the focus.
 *
 * The labels come after the field's one stop in the order Tab takes, clockwise round the edge
 * from the top left corner. The host keeps the card in hand while the focus goes from it into
 * its labels or the list of one (`keeps`), and until the operator leaves them for anywhere but
 * that card (`release`). A label the focus or an open list is on stays where it stood when the
 * camera's move or a merge would take it away, until the operator leaves it. Where the field
 * shrinks under it, it stays at that place along its edge, held inside the field as it is now
 * (`withKept`), so neither it nor the list it opens is left outside the window.
 *
 * A wheel over a label zooms the field under it, as it would over the field.
 *
 * Each label carries `data-edge-label` with the ids of the tasks it stands for, comma
 * separated, one for a single label: the hook a test finds a label by.
 */
import { computed, onScopeDispose, ref, shallowRef, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { useVueFlow } from '@vue-flow/core'
import { useElementSize, useWindowSize } from '@vueuse/core'

import {
  EDGE_LABEL,
  edgeLabels,
  inSight,
  labelWidth,
  leaving,
  taskEnds,
  withKept,
} from '@/widgets/work-item-graph/utils/graphEdgeLabels.ts'
import type {
  EdgeLabel,
  EdgeSide,
  LeavingEnd,
  TaskEnd,
} from '@/widgets/work-item-graph/utils/graphEdgeLabels.ts'
import type { GraphLayout } from '@/widgets/work-item-graph/utils/graphLayout.ts'

import { useFontRevision } from '@/shared/lib/useFontRevision.ts'
import type { MenuEntry } from '@/shared/ui/menuEntries.ts'
import { overlayPagePointerSurface } from '@/shared/ui/overlayStack.ts'
import { vScrimOpening } from '@/shared/ui/scrimOpenings.ts'
import { vTooltip } from '@/shared/ui/tooltipAnchors.ts'
import VIcon from '@/shared/ui/VIcon.vue'
import VMenu from '@/shared/ui/VMenu.vue'

const props = defineProps<{
  flowId: string
  placed: GraphLayout | null
  /** The task in hand, whose lines are labelled; null for none. */
  task: string | null
  /** A task's number and title, by its id; null for one the field cannot name. */
  brief: (id: string) => { reference: string; title: string } | null
}>()

const emit = defineEmits<{
  /** Bring the drawn end into sight. While the drawer is open, only the visible width is usable. */
  go: [end: string, keyboard: boolean, visibleWidth?: number]
  /** The operator has left the labels of `task`, for somewhere other than its card. */
  release: [task: string]
}>()

const { t } = useI18n()
const { dimensions, viewport, vueFlowRef } = useVueFlow({ id: props.flowId })
const drawer = computed(overlayPagePointerSurface)
const { width: drawerWidth } = useElementSize(drawer, undefined, { box: 'border-box' })
const { width: windowWidth } = useWindowSize()
const pointerOnly = computed(() => drawer.value !== null)
const labelTabIndex = computed(() => (pointerOnly.value ? -1 : undefined))
const visibleWidth = computed(() => {
  const width = dimensions.value.width
  const field = vueFlowRef.value
  const surface = drawer.value
  if (!surface || !field) return width
  // The grip reaches into the field, and moves with the drawer during its slide.
  const grip = surface.querySelector(':scope > [data-overlay-resizer]')
  const gripOutset = grip
    ? Math.max(0, surface.getBoundingClientRect().left - grip.getBoundingClientRect().left)
    : 0
  // The drawer comes in from the right. Use its settled width throughout the slide.
  const edge = windowWidth.value - (drawerWidth.value || surface.offsetWidth) - gripOutset
  return Math.max(0, Math.min(width, edge - field.getBoundingClientRect().left))
})

const ends = computed(() => taskEnds(props.placed, props.task))

type Label = EdgeLabel<TaskEnd> & { key: string }
const labels = shallowRef<Label[]>([])
/** The label the focus is on, and the one whose list is open: each stays while it is. */
const focusedKey = ref<string | null>(null)
const openKey = ref<string | null>(null)

const keyOf = (members: readonly TaskEnd[]) => members.map((end) => end.id).join(',')
const ARROWS: Record<EdgeSide, string> = {
  bottom: 'arrow-down',
  left: 'arrow-left',
  right: 'arrow-right',
  top: 'arrow-up',
}
/** Which way a label moves from where it stands: its middle on the side that faces its edge. */
const SHIFTS: Record<EdgeSide, string> = {
  bottom: '-50%, -100%',
  left: '0, -50%',
  right: '-100%, -50%',
  top: '-50%, 0',
}

/** How wide a merged label of `count` is drawn, at most. */
const mergedWidth = (count: number) => labelWidth(t('graph.edgeLabel.more', { count }))

/** The labels for the camera as it stands now: none while the task in hand has no drawn line. */
function update() {
  frame = 0
  if (ends.value.length === 0 || !visibleWidth.value) {
    labels.value = []
    return
  }
  const camera = viewport.value
  const size = {
    width: visibleWidth.value,
    height: dimensions.value.height,
    rightCovered: pointerOnly.value,
  }
  const leavingEnds = ends.value.flatMap((end): LeavingEnd<TaskEnd>[] => {
    if (inSight(end.box, camera, size)) return []
    const at = leaving(end.route, camera, size, EDGE_LABEL.inset)
    const words = props.brief(end.id)?.reference
    return at && words ? [{ at, member: end, width: labelWidth(words) }] : []
  })
  const now = edgeLabels(leavingEnds, size, { ...EDGE_LABEL, merged: mergedWidth }).map(
    (label) => ({ ...label, key: keyOf(label.members) }),
  )
  const kept = new Set([focusedKey.value, openKey.value])
  labels.value = withKept(now, labels.value, kept, size)
}

const fonts = useFontRevision()
let frame = 0
/*
 * The camera is read only while there is a line to label, and once a frame at most. Labels
 * go in that frame too, not at once: a panel that closes lets its card go a moment before the
 * focus it gives back takes the card in hand again, and labels taken away at once were gone
 * for a frame between the two.
 */
watch(
  () =>
    ends.value.length > 0
      ? [fonts.value, ends.value, viewport.value, visibleWidth.value, dimensions.value.height]
      : null,
  () => {
    if (frame === 0) frame = requestAnimationFrame(update)
  },
  { immediate: true },
)
onScopeDispose(() => cancelAnimationFrame(frame))

const placeStyle = ({ place }: Label) => ({
  transform: `translate(${place.x}px, ${place.y}px) translate(${SHIFTS[place.side]})`,
})

const words = (end: TaskEnd) => props.brief(end.id)?.reference ?? ''
const hint = (end: TaskEnd) => {
  const text = props.brief(end.id)?.title ?? ''
  return end.folded ? { text, note: t('graph.edgeLabel.folded') } : text
}
const mergedName = (label: Label) =>
  t('graph.edgeLabel.merged', {
    count: label.members.length,
    references: label.members.map((end) => words(end)).join(', '),
  })
const isOpen = (label: Label) => openKey.value === label.key
function entries(label: Label): MenuEntry[] {
  return label.members.map((end) => {
    const brief = props.brief(end.id)
    const named = { reference: brief?.reference ?? '', title: brief?.title ?? '' }
    return {
      key: end.id,
      kind: 'action' as const,
      label: t(end.folded ? 'graph.edgeLabel.entryFolded' : 'graph.edgeLabel.entry', named),
      // The choice takes the focus to its task, once the list has gone.
      opens: true,
      select: () => goTo(end, true),
    }
  })
}

function goTo(end: TaskEnd, keyboard: boolean) {
  emit(
    'go',
    end.end,
    keyboard && !pointerOnly.value,
    pointerOnly.value ? visibleWidth.value : undefined,
  )
}

/** A press of the pointer sends a click with a count; Enter and Space send one without. */
const go = (end: TaskEnd, event: MouseEvent) => goTo(end, event.detail === 0)

const root = useTemplateRef<HTMLElement>('root')

/** Whether the focus, going to `to`, stays with the task: in its labels, or on its card. */
function staysWith(to: EventTarget | null) {
  if (!(to instanceof HTMLElement)) return false
  if (root.value?.contains(to)) return true
  return to.closest<HTMLElement>('[data-walk-target]')?.dataset.walkTarget === props.task
}
function release() {
  if (props.task !== null) emit('release', props.task)
}

function onFocusIn(event: FocusEvent) {
  const target = event.target instanceof HTMLElement ? event.target : null
  focusedKey.value = target?.closest<HTMLElement>('[data-edge-key]')?.dataset.edgeKey ?? null
}
function onFocusOut(event: FocusEvent) {
  if (event.relatedTarget instanceof Node && root.value?.contains(event.relatedTarget)) return
  focusedKey.value = null
  if (openKey.value === null && !staysWith(event.relatedTarget)) release()
}
/**
 * A list that closed gives the focus back to its label, or a choice there takes it to its task,
 * once the list has gone, on a timer of Reka's own; a press outside leaves it where it lands.
 * So whether the operator has left the labels is read after that timer, two tasks on.
 */
let settling = 0
function onOpen(key: string, open: boolean) {
  window.clearTimeout(settling)
  if (open) {
    openKey.value = key
    return
  }
  openKey.value = null
  if (pointerOnly.value) return
  settling = window.setTimeout(() => {
    settling = window.setTimeout(() => {
      if (root.value?.contains(document.activeElement)) return
      focusedKey.value = null
      if (!staysWith(document.activeElement)) release()
    })
  })
}
onScopeDispose(() => window.clearTimeout(settling))

/** A wheel over a label is the field's: handed to the drawing Vue Flow zooms. */
function onWheel(event: WheelEvent) {
  if (pointerOnly.value) return
  const drawing = vueFlowRef.value?.querySelector('.vue-flow__viewport')
  if (!drawing) return
  event.preventDefault()
  drawing.dispatchEvent(new WheelEvent(event.type, event))
}

defineExpose({
  /** Whether focus going to `to` stays in the labels: on one, or in the list one has open. */
  keeps: (to: EventTarget | null) =>
    openKey.value !== null || (to instanceof Node && root.value?.contains(to) === true),
})
</script>

<template>
  <div
    ref="root"
    class="graph-edge-labels"
    @focusin="onFocusIn"
    @focusout="onFocusOut"
    @wheel="onWheel"
  >
    <div
      v-for="label in labels"
      :key="label.key"
      class="graph-edge-label-place"
      :data-edge-key="label.key"
      :style="placeStyle(label)"
    >
      <button
        v-if="label.members.length === 1"
        v-scrim-opening="pointerOnly"
        v-tooltip.detail="hint(label.members[0])"
        class="graph-edge-label reach reach-box"
        type="button"
        :data-edge-label="label.key"
        :aria-label="t('graph.edgeLabel.go', { reference: words(label.members[0]) })"
        :tabindex="labelTabIndex"
        @mousedown.prevent
        @click="(event) => go(label.members[0], event)"
      >
        <VIcon
          :name="ARROWS[label.place.side]"
          :size="12"
        />
        <span>{{ words(label.members[0]) }}</span>
      </button>
      <VMenu
        v-else
        :entries="entries(label)"
        :label="mergedName(label)"
        :open="isOpen(label)"
        :keep-focus="pointerOnly"
        @update:open="(open) => onOpen(label.key, open)"
      >
        <template #trigger>
          <button
            v-scrim-opening="pointerOnly"
            class="graph-edge-label reach reach-box"
            type="button"
            :data-edge-label="label.key"
            :aria-label="mergedName(label)"
            :tabindex="labelTabIndex"
          >
            <VIcon
              :name="ARROWS[label.place.side]"
              :size="12"
            />
            <span>{{ t('graph.edgeLabel.more', { count: label.members.length }) }}</span>
          </button>
        </template>
      </VMenu>
    </div>
  </div>
</template>

<style scoped>
/* Over the drawing and its ground, as Vue Flow's own panels stand, and the field's size: a
   press anywhere but on a label goes through to the field. */
.graph-edge-labels {
  position: absolute;
  inset: 0;
  z-index: 5;
  overflow: hidden;
  pointer-events: none;
}

.graph-edge-label-place {
  position: absolute;
  top: 0;
  left: 0;
  pointer-events: auto;
}

/* A line of content's action: the control's fill, a step lighter under the pointer, the words
   of the field's own controls, and the number in figures of one width, so a label's width is
   what its estimate says at most. */
.graph-edge-label {
  display: inline-flex;
  gap: var(--space-1);
  align-items: center;
  block-size: var(--size-control-inline);
  min-block-size: var(--size-control-inline);
  padding: 0 var(--space-2);
  border: 0;
  color: var(--color-text);
  font: var(--font-chip);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
  background: var(--color-control-surface);
  border-radius: var(--radius-control);
  cursor: pointer;

  &:hover {
    background: var(--color-surface-active);
  }
}

/* A forced palette clears the fill. A label is a way to somewhere else, so it takes the
   palette's colour for a link, apart from a card's text and a live line's highlight, and an
   edge in it; its focus ring takes the palette's highlight. */
@media (forced-colors: active) {
  .graph-edge-label {
    color: LinkText;
    background: Canvas;
    outline: 1px solid LinkText;
    outline-offset: -1px;
    forced-color-adjust: none;

    &:focus-visible {
      outline: var(--size-focus-ring) solid Highlight;
      outline-offset: 2px;
    }
  }
}
</style>

<style scoped src="@/shared/ui/reach.css"></style>
