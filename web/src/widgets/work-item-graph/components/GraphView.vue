<script setup lang="ts">
/**
 * Shared planning data supplies the field; Vue Flow owns camera and interaction.
 *
 * A drawn node is a place the layout gave an id. What it says — the item's
 * brief, a frame's counts — is read here by that id from what the host sent
 * last, so a frame of the stream that changes only those redraws the words and
 * leaves the places where they were.
 *
 * The canvas holds two rows: the flow and the controls' strip. The chrome
 * is beside the flow rather than on it, so no node is ever drawn under it, however the
 * camera stands. The field is as tall as its row, and the row grows to the field's
 * floor (`GraphField`): with no floor a window about 360px tall left the field nothing and
 * cut the camera's strip, and a floor the row did not hold once ran the field over that
 * strip. The canvas grows round the row, and a window too short for it — a phone held on
 * its side — scrolls the section, so the strip is reached whole. The section's scrollport
 * reaches a ring's width (`--space-1`: the 2px ring and its 2px offset) past its drawn edge
 * on each side, so a ring or a finger's reach on the bar's last control is not cut where it
 * stood whole over the workspace's gutter before the section scrolled. Its end reaches
 * further by the width of its own scrollbar (`useGraphSectionGutter`), so the bar and the
 * canvas keep the workspace head's edges while a classic scrollbar shows.
 */
import { computed, useId, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'

import GraphBar from '@/widgets/work-item-graph/components/GraphBar.vue'
import GraphCardMenu from '@/widgets/work-item-graph/components/GraphCardMenu.vue'
import GraphControls from '@/widgets/work-item-graph/components/GraphControls.vue'
import GraphEdge from '@/widgets/work-item-graph/components/GraphEdge.vue'
import GraphEdgeLabels from '@/widgets/work-item-graph/components/GraphEdgeLabels.vue'
import GraphEmptyState from '@/widgets/work-item-graph/components/GraphEmptyState.vue'
import GraphField from '@/widgets/work-item-graph/components/GraphField.vue'
import GraphFrame from '@/widgets/work-item-graph/components/GraphFrame.vue'
import GraphFrameHeads from '@/widgets/work-item-graph/components/GraphFrameHeads.vue'
import GraphLayoutStatus from '@/widgets/work-item-graph/components/GraphLayoutStatus.vue'
import GraphLegend from '@/widgets/work-item-graph/components/GraphLegend.vue'
import GraphLinkStrip from '@/widgets/work-item-graph/components/GraphLinkStrip.vue'
import GraphLiveFlow from '@/widgets/work-item-graph/components/GraphLiveFlow.vue'
import GraphMenuSign from '@/widgets/work-item-graph/components/GraphMenuSign.vue'
import GraphNodeCard from '@/widgets/work-item-graph/components/GraphNodeCard.vue'
import { useGraphActions } from '@/widgets/work-item-graph/composables/useGraphActions.ts'
import { useGraphCamera } from '@/widgets/work-item-graph/composables/useGraphCamera.ts'
import type { GraphCameraMemory } from '@/widgets/work-item-graph/composables/useGraphCamera.ts'
import { provideGraphCameraRest } from '@/widgets/work-item-graph/composables/useGraphCameraRest.ts'
import { provideGraphFarDash } from '@/widgets/work-item-graph/composables/useGraphFarDash.ts'
import { useGraphFlowElements } from '@/widgets/work-item-graph/composables/useGraphFlowElements.ts'
import { useGraphGroundTap } from '@/widgets/work-item-graph/composables/useGraphGroundTap.ts'
import { useGraphKey } from '@/widgets/work-item-graph/composables/useGraphKey.ts'
import { useGraphKeyboard } from '@/widgets/work-item-graph/composables/useGraphKeyboard.ts'
import { provideGraphLineCrowd } from '@/widgets/work-item-graph/composables/useGraphLineCrowd.ts'
import { useGraphLineJump } from '@/widgets/work-item-graph/composables/useGraphLineJump.ts'
import type { LinkAsk } from '@/widgets/work-item-graph/composables/useGraphLinkPick.ts'
import { provideGraphLiveScale } from '@/widgets/work-item-graph/composables/useGraphLiveScale.ts'
import { useGraphNodeMarks } from '@/widgets/work-item-graph/composables/useGraphNodeMarks.ts'
import { useGraphPanCapture } from '@/widgets/work-item-graph/composables/useGraphPanCapture.ts'
import { useGraphPanFocus } from '@/widgets/work-item-graph/composables/useGraphPanFocus.ts'
import { useGraphProjection } from '@/widgets/work-item-graph/composables/useGraphProjection.ts'
import type { OtherSpaceEnds } from '@/widgets/work-item-graph/composables/useGraphProjection.ts'
import { useGraphSectionGutter } from '@/widgets/work-item-graph/composables/useGraphSectionGutter.ts'
import { useGraphWheelThrough } from '@/widgets/work-item-graph/composables/useGraphWheelThrough.ts'
import type { ChainFromCard } from '@/widgets/work-item-graph/utils/chainHolders.ts'
import { drawnBranch } from '@/widgets/work-item-graph/utils/graphCamera.ts'
import { FOUND_FRAME } from '@/widgets/work-item-graph/utils/graphGeometry.ts'
import type {
  LiveWork,
  PlacedFrame,
  PlacedNode,
} from '@/widgets/work-item-graph/utils/graphGeometry.ts'
import type { GraphScope } from '@/widgets/work-item-graph/utils/graphLayout.ts'
import { endBox } from '@/widgets/work-item-graph/utils/graphLineReach.ts'
import { workFillsAt } from '@/widgets/work-item-graph/utils/graphLiveWork.ts'
import { foldTarget, frameTarget } from '@/widgets/work-item-graph/utils/graphWalk.ts'

import { waitingOn } from '@/entities/work-item/utils/waiting.ts'

import type { ChainScope } from '@/shared/api/planningChainApi.ts'
import type { PlanningEdge, WorkItemBrief } from '@/shared/api/planningModel.ts'
import type { PlanningSpaceRef } from '@/shared/api/platformPlanningRefs.ts'

const props = defineProps<{
  cameraMemory: GraphCameraMemory
  edges: PlanningEdge[]
  items: WorkItemBrief[]
  open: boolean
  scopeKind: GraphScope['kind']
  scopeRootId: string | null
  space: string
  version: number
  /** The card a menu here asked for this chain from: the camera and the focus come to it. */
  askedFrom?: string | null
  /**
   * The branch of the chain the card chose: the goal it was filed under (`''`
   * for none), its members, and that goal's own id when the chain holds it.
   */
  branch?: { head: string | null; members: readonly string[]; reference: string } | null
  /** The chain this field is scoped to, named in its header chip. */
  chain?: { members: readonly string[]; reference: string; scope: ChainScope; total: number } | null
  /** The far ends of the links with other spaces, which stand in their spaces' frames. */
  ends?: OtherSpaceEnds
  /** The queue and the search the items were narrowed by; a new one frames the field afresh. */
  filter?: string
  /** Moves each time the host asks the field to take focus once it is framed. */
  focusRequest?: number
  /** What an agent's session is doing now on each item that has live work, by id. */
  live?: Readonly<Record<string, LiveWork>>
  /** The news of that work stopped, so none is marked, and the status line says why. */
  liveLost?: boolean
  selectedId?: string | null
  /** The space's own links, when `edges` are a chain's. */
  spaceEdges?: PlanningEdge[]
  /** The whole space, when `items` is what a filter let through: frames count their goal's work. */
  spaceItems?: WorkItemBrief[]
  /** The space as an address names it, which a copied link carries. */
  spaceRef?: PlanningSpaceRef
  writable?: boolean
}>()

const emit = defineEmits<{
  /** A chain a card is in, chosen in the card's menu. */
  'chain': [chain: ChainFromCard]
  'exit-branch': []
  'exit-chain': []
  /** The other end of a link is to be found by its title instead of on the field. */
  'link-find': [ask: LinkAsk]
  'open': [reference: string]
}>()
/** Whether a chain's closed members are drawn; the host keeps it in the address. */
const showClosed = defineModel<boolean>('showClosed', { default: false })
const spaceShowDone = defineModel<boolean>('spaceShowDone', { default: false })

const { t } = useI18n()

const {
  applyFocus,
  drawn: drawnField,
  emptyOpen,
  emptySpace,
  focusSet,
  hiddenDone,
  includesOtherSpaces,
  inHand,
  live,
  measure,
  openTotal,
  placed,
  pending,
  projected,
  failed,
  retry,
  ready,
  showDone,
  toggle,
  unread,
} = useGraphProjection(
  () => ({
    edges: props.edges,
    filtered: Boolean(props.filter),
    scopeRootId: props.scopeRootId,
    live: props.live,
    members: props.chain?.members,
    nodes: props.items,
    open: props.open,
    scopeKind: props.scopeKind,
    space: props.space,
    spaceItems: props.spaceItems,
    ends: props.ends,
    version: props.version,
  }),
  () => props.selectedId ?? null,
  {
    branch: () => branchFrame.value?.ids ?? null,
    chainShowDone: showClosed,
    spaceShowDone,
    measured: true,
  },
)

/** Whether a drawing is on the field: a layout over it runs in the background. */
const drawn = computed(() => placed.value !== null)
/** Busy while a layout runs; absent otherwise, because `aria-busy="false"` is a claim. */
const busyMark = computed(() => pending.value || undefined)

/** Which empty the field is in, if any; the first cause wins. */
const emptyKind = computed(() => {
  if (emptySpace.value) return 'space'
  return emptyOpen.value ? 'open' : null
})

const readyIdSet = computed(() => new Set(ready.value.map((node) => node.work_item_id)))

/** The branch as drawn: framed whole and kept lit. */
const branchFrame = computed(() =>
  props.branch && placed.value ? drawnBranch(props.branch, placed.value) : null,
)
/** Whether a frame is the branch's: its goal's, or the band its work stands in. */
const isBranchFrame = (frame: PlacedFrame) => branchFrame.value?.frameId === frame.id
/** Whether a node is in the branch the card chose. */
const inBranch = (node: PlacedNode) => branchFrame.value?.ids.has(node.work_item_id) ?? false
const branchChip = computed(() => (branchFrame.value ? (props.branch?.reference ?? null) : null))

/** Whether the space says this node is ready, asked per node it draws. */
function isReady(node: PlacedNode): boolean {
  return readyIdSet.value.has(node.work_item_id)
}

/** What each node waits on, read from the links the field was given. */
const waiting = computed(() => waitingOn(props.edges, props.items))
const waitingFor = (node: PlacedNode) => waiting.value.get(node.work_item_id) ?? null

/** What each drawn place says now: the projection lays today's briefs and counts on it by id. */
const cardById = computed(
  () => new Map(drawnField.value?.nodes.map((node) => [node.work_item_id, node]) ?? []),
)
const frameById = computed(
  () => new Map(drawnField.value?.frames.map((frame) => [frame.id, frame])),
)

/** The card drawn at a place: none, or one. */
const cardAt = (id: string) => [cardById.value.get(id)].filter((node) => node !== undefined)

/** The frame drawn at a place: none, or one. */
const frameAt = (id: string) => [frameById.value.get(id)].filter((frame) => frame !== undefined)

const liveOf = (node: PlacedNode) => live.value[node.work_item_id] ?? null

/**
 * A card standing in a drawn frame: the frame names its goal, so the card does not —
 * except a chain's found work, whose goal stands outside the chain and no frame names.
 */
const isFramed = (node: PlacedNode) => frameById.value.has(node.frameId)

const { inChain, isChainRoot, isRecessed, legend, nodeChainGroup, parentReference, referenceById } =
  useGraphNodeMarks({
    scopeRootId: () => props.scopeRootId,
    focusSet,
    items: () => props.items,
    members: () => props.chain?.members,
    placed: drawnField,
    scopeKind: () => props.scopeKind,
  })

/** The goal chip, on a card no frame round it names. */
function chipFor(node: PlacedNode): string | undefined {
  return isFramed(node) && node.frameId !== FOUND_FRAME ? undefined : parentReference(node)
}

/**
 * The chain's root while the field is narrowed to a chain. Its frame is the field's outer
 * frame, and its header carries the root mark, as its card did.
 */
const chainRootId = computed(() => (inChain.value ? props.scopeRootId : null))
const isRootFrame = (frame: PlacedFrame) => frame.id === chainRootId.value

// Each mounted field and its controls share one Vue Flow store, even when
// another tab draws some of the same tasks at a different zoom.
const flowId = useId()
const {
  anchorId,
  arrivalId,
  farDash,
  far,
  fitted,
  fitPartial,
  fitSmallText,
  fitWhole,
  holdFilter,
  holdFrame,
  lookAt,
  minZoom,
  overview,
  onFlowInit,
  readNode,
  reveal,
} = useGraphCamera({
  branch: () => branchFrame.value,
  flowId,
  memory: props.cameraMemory,
  placed,
  rootId: () => chainRootId.value,
  selectedId: () => props.selectedId ?? props.askedFrom ?? null,
  scopes: [
    () => props.space,
    () => props.scopeKind,
    () => props.scopeRootId,
    () => props.branch?.reference,
  ],
  narrowings: [() => props.filter, showDone],
})
provideGraphFarDash(farDash)
provideGraphLiveScale(flowId)
provideGraphCameraRest(flowId)
provideGraphLineCrowd(() => drawnField.value?.edges, inHand)

const { anyMoving, hasEdges, holds, moving, signs, workingIn } = useGraphKey({
  drawn: drawnField,
  farReachable: () => workFillsAt(minZoom.value),
  inChain: () => inChain.value,
  item: (id) => briefById.value.get(id),
  live,
  ready: () => readyIdSet.value,
})
/** Whether the field draws a mark to explain, or counts what the reader would not expect. */
const keyed = computed(
  () =>
    legend.value.groups.length > 0 ||
    hasEdges.value ||
    anyMoving.value ||
    signs.value.length > 0 ||
    holds.value ||
    includesOtherSpaces.value,
)

const chainChip = computed(() => props.chain ?? null)

const {
  nodes: flowNodes,
  edges: flowEdges,
  liveLines,
} = useGraphFlowElements({
  focusSet,
  placed: drawnField,
  moving,
})

const canvas = useTemplateRef<HTMLElement>('canvas')
useGraphSectionGutter(useTemplateRef('bar'))
// First: a press that stayed one moves the focus before a line or a frame's ground takes it.
useGraphPanFocus(canvas, flowId)
// Before the rest: the click a held finger ends in is not a press on what lies under it.
const {
  ask,
  chainFrom,
  chooses,
  closeMenu,
  leaveLink,
  menu,
  menuOn,
  openMenu,
  refuses,
  sign,
  startLink,
} = useGraphActions({
  canvas,
  cards: cardById,
  frames: frameById,
  overview,
  placed,
  briefOf: (id) => briefById.value.get(id),
  focus: applyFocus,
  links: () => props.spaceEdges ?? props.edges,
  root: () => props.scopeRootId,
  spaceItems: () => props.spaceItems ?? props.items,
  writable: () => props.writable === true,
})
// Before the ground's tap: a press that finds a line is the line's, not the ground's under it.
useGraphLineJump({ field: canvas, flowId, placed, reveal })
useGraphGroundTap(canvas)
useGraphPanCapture(canvas)
useGraphWheelThrough(canvas)

const {
  focusNode,
  isTabStop,
  onFocus: keyboardFocus,
  onKeydown,
  walkTo,
} = useGraphKeyboard({
  anchorId,
  arrivalId,
  canvas,
  fitted,
  focusRequest: () => props.focusRequest,
  overview,
  placed,
  reveal,
})

async function goToReadableNode() {
  const target = await readNode()
  if (target !== null) await focusNode(target)
}

function rememberGraphTarget(event: Event) {
  const element = event.target
  if (!(element instanceof Element)) return
  const target = element.closest<HTMLElement>('[data-walk-target]')?.dataset.walkTarget
  if (target) lookAt(target)
}

function changeShownWork(show: boolean) {
  if (show === showDone.value) return
  if (!chainChip.value) holdFilter()
  showDone.value = show
}

function onNodeClick(id: string) {
  // Mouse and keyboard activation both arrive once through Vue Flow. A frame's
  // header holds its own two buttons, so a press on a frame opens nothing here.
  if (cardById.value.has(id) && chooses(id)) return
  const reference = cardById.value.has(id) ? referenceById.value.get(id) : undefined
  if (reference) emit('open', reference)
}

function onNodeFocus(id: string) {
  if (keyboardFocus(id)) applyFocus({ type: 'focus', id })
}

const edgeLabels = useTemplateRef<InstanceType<typeof GraphEdgeLabels>>('edgeLabels')

/** The card lost focus; one that gave it to the labels of its own lines stays in hand there. */
function onNodeBlur(id: string, to: EventTarget | null) {
  if (edgeLabels.value?.keeps(to) || menuOn(id)) return
  applyFocus({ type: 'blur', id })
}

/** Each task a label may name, by id: drawn here, let through by no filter, or in another space. */
const briefById = computed(
  () =>
    new Map(
      [...(props.ends?.all ?? []), ...(props.spaceItems ?? []), ...props.items].map((item) => [
        item.work_item_id,
        item,
      ]),
    ),
)
function briefOf(id: string) {
  const item = briefById.value.get(id)
  return item ? { reference: item.reference, title: item.title } : null
}

/**
 * A label sends the camera to the drawn end its line runs to, at the operator's zoom, as a
 * press on the line does; from the keyboard, the keyboard walks there too.
 */
function goToEnd(end: string, keyboard: boolean, visibleWidth?: number) {
  if (keyboard && walkTo(end)) return
  const box = placed.value && endBox(placed.value, end)
  if (box) reveal(box, undefined, visibleWidth)
}

/** Which of a frame's two header buttons is the field's Tab stop, if either is. */
function frameStop(frame: PlacedFrame): string | null {
  return [foldTarget(frame.id), frameTarget(frame.id)].find((id) => isTabStop(id)) ?? null
}

/** A header button took focus: the keyboard stands on it; a frame lights no lineage. */
function onFrameFocus(target: string) {
  keyboardFocus(target)
}

/** While a link is asked for, only what cannot be its other end steps back, not what the card in
    hand has no line to. */
const recessed = (node: PlacedNode) => (ask.value ? refuses(node.work_item_id) : isRecessed(node))

/** A goal's button: its card, or the other end of the link being asked for. */
function openFrame(frame: PlacedFrame, reference: string) {
  if (!chooses(frame.id)) emit('open', reference)
}

function showChain(root: string) {
  const chain = chainFrom(root)
  if (chain) emit('chain', chain)
}

function findOtherEnd() {
  if (!ask.value) return
  emit('link-find', ask.value)
  leaveLink()
}

const linkTarget = computed(() =>
  props.spaceRef && menu.value
    ? {
        space_ref: props.spaceRef,
        reference: menu.value.item.reference,
        writable: props.writable === true,
      }
    : null,
)
const hintId = useId()

/** Fold or open a frame with its header held where it was pressed. */
function toggleFrame(frameId: string) {
  holdFrame(frameId)
  toggle(frameId)
}
</script>

<template>
  <section
    v-show="open"
    class="graph"
    :aria-label="t('graph.title')"
    :aria-busy="busyMark"
    :aria-describedby="hintId"
  >
    <p
      :id="hintId"
      class="visually-hidden"
    >
      {{ t('graph.menuHint') }}
    </p>
    <GraphBar
      ref="bar"
      :show-done="showDone"
      :chain="chainChip"
      :branch="branchChip"
      :open-total="openTotal"
      :hidden-done="hiddenDone"
      :ready-count="ready.length"
      :keyed="keyed"
      @update:show-done="changeShownWork"
      @exit-chain="emit('exit-chain')"
      @exit-branch="emit('exit-branch')"
    >
      <template #key>
        <GraphLegend
          :groups="legend.groups"
          :names="legend.names"
          :has-edges="hasEdges"
          :holds="holds"
          :moving="anyMoving"
          :shared="includesOtherSpaces"
          :signs="signs"
        />
      </template>
    </GraphBar>

    <GraphEmptyState
      v-if="emptyKind"
      :kind="emptyKind"
      :count="hiddenDone"
      @reveal="showDone = true"
    />

    <!-- The field's keys: the arrows, Home and End walk its nodes, which are the -->
    <!-- focusable controls inside it; the field itself is no control. -->
    <!-- eslint-disable-next-line vuejs-accessibility/no-static-element-interactions -->
    <div
      v-show="!emptyKind"
      ref="canvas"
      class="graph-canvas"
      :class="[{ settled: fitted, linking: ask }]"
      @keydown="onKeydown"
      @pointerover="rememberGraphTarget"
      @focusin="rememberGraphTarget"
    >
      <GraphField
        :flow-id="flowId"
        :nodes="flowNodes"
        :edges="flowEdges"
        :settled="fitted"
        :min-zoom="minZoom"
        @init="onFlowInit"
        @node-click="onNodeClick"
      >
        <template #edge="edgeProps">
          <GraphEdge
            :id="edgeProps.id"
            :source="edgeProps.source"
            :target="edgeProps.target"
            :data="edgeProps.data"
            :marker-end="edgeProps.markerEnd"
          />
        </template>
        <template #frame="{ data }">
          <GraphFrame
            v-for="frame in frameAt(data.id)"
            :key="frame.id"
            :frame="frame"
            :far="far"
            :overview="overview"
            :root="isRootFrame(frame)"
            :marked="isBranchFrame(frame)"
            :tab-stop="frameStop(frame)"
            :working="workingIn(frame)"
            @focus="onFrameFocus"
            @toggle="toggleFrame"
            @open="(reference) => openFrame(frame, reference)"
          />
        </template>
        <template #card="{ data }">
          <GraphNodeCard
            v-for="node in cardAt(data.id)"
            :key="node.work_item_id"
            :node="node"
            :ready="isReady(node)"
            :recessed="recessed(node)"
            :marked="inBranch(node)"
            :framed="isFramed(node)"
            :chain-group="nodeChainGroup(node)"
            :parent-reference="chipFor(node)"
            :root="isChainRoot(node)"
            :overview="overview"
            :tabbable="isTabStop(node.work_item_id)"
            :waiting-on="waitingFor(node)"
            :live="liveOf(node)"
            @focus="onNodeFocus"
            @blur="onNodeBlur"
          />
        </template>
        <template #pane>
          <GraphLiveFlow :lines="liveLines" />
          <GraphMenuSign
            v-if="sign"
            :box="sign.box"
            :expanded="sign.expanded"
            :flow-id="flowId"
            :reference="sign.reference"
            @open="(element) => sign && openMenu(sign.target, element)"
          />
        </template>
        <template #overlay>
          <GraphLinkStrip
            :ask="ask"
            @find="findOtherEnd"
            @leave="leaveLink"
          />
          <GraphEdgeLabels
            ref="edgeLabels"
            :flow-id="flowId"
            :placed="placed"
            :task="inHand"
            :brief="briefOf"
            @go="goToEnd"
            @release="(task) => applyFocus({ type: 'blur', id: task })"
          />
        </template>
      </GraphField>
      <GraphControls
        :flow-id="flowId"
        :partial="fitted && fitPartial"
        :overview="fitted && fitSmallText"
        @fit="fitWhole"
        @read-node="goToReadableNode"
      >
        <GraphLayoutStatus
          :drawn="drawn"
          :failed="failed"
          :live-lost="liveLost"
          :pending="pending"
          :unread="unread"
          @retry="retry"
        />
      </GraphControls>
      <GraphFrameHeads
        v-if="projected"
        :projection="projected"
        :root-id="chainRootId"
        @measured="measure"
      />
    </div>
    <GraphCardMenu
      v-if="menu"
      :key="menu.item.work_item_id"
      :at="menu.at"
      :chains="menu.chains"
      :folded="menu.folded"
      :item="menu.item"
      :target="linkTarget"
      :writable="menu.writable"
      @chain="showChain"
      @close="closeMenu"
      @fold="toggleFrame(menu.item.work_item_id)"
      @link="startLink"
      @open="emit('open', menu.item.reference)"
    />
  </section>
</template>

<style scoped>
.graph {
  --graph-gutter: 0px; /* Its scrollbar's width (`useGraphSectionGutter`). */

  position: relative;
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  min-height: 0;
  padding-inline: var(--space-1); /* A ring's room: see the script's head. */
  margin-inline: calc(-1 * var(--space-1)) calc(-1 * var(--space-1) - var(--graph-gutter));
  background: var(--color-surface-recess) content-box;
  overflow-y: auto; /* A window too short for the field's floor scrolls here. */
  container-type: size; /* Its height bounds the field's floor (`GraphField`). */
}

.graph-canvas {
  display: grid;
  flex: 1 1 auto;
  grid-template-rows: minmax(min-content, 1fr) auto; /* As tall as the field's floor. */
  min-height: min-content;
  border: 1px solid var(--color-rule);
  background: var(--color-surface-recess);
  overflow: hidden;
  border-radius: var(--radius-card);

  /* A press here chooses the other end of a link instead of opening it. */
  &.linking {
    --graph-press-cursor: crosshair;
  }
}
</style>
