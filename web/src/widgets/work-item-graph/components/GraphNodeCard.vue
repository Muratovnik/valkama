<script setup lang="ts">
/**
 * The card owns claim/state presentation; Vue Flow owns exactly-once activation.
 * Its facets are the registry's: workable is said quietly in the state's place
 * (it was the boldest ink on half the cards), a node an open blocker holds
 * names it wherever it lives, and the glyphs are read, not pressed — the card
 * is one button, and a control inside a button is no control at all. A task at work that
 * nobody works on says what it waits for in the holder's place, as a tile does under its title.
 *
 * A card an agent is working on now is ringed in the hue of work under way, close up and as a
 * block alike (`data-live-ring`, its stroke `data-live-ring-stroke`): a held card is already
 * that hue as a block, and the ring is what tells work going on from a session's hold at a
 * zoom where no word is left. The ring
 * stands 2px off the card and is 2px wide on the screen down to a quarter; farther out each
 * half stays 8 of the field's units and shrinks with the card (`liveMarksAt`). Zoomed out
 * past a half it crosses the progress strip, the last row of a frame's header 8 units over
 * the card, and never the header's words; past about
 * a third meets the disc of the card over it, as the price of its one size. Only a card with live work on it reads the
 * zoom's scale (`useGraphLiveScale`) and writes the marks' sizes on itself, for its ring and
 * its block's sign: every other card keeps no value that follows the zoom, and of them only
 * a held block reads the one zoom where its fill changes (`GraphNodeBlock`).
 */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import { Handle, Position } from '@vue-flow/core'

import GraphLiveMark from '@/widgets/work-item-graph/components/GraphLiveMark.vue'
import GraphNodeBlock from '@/widgets/work-item-graph/components/GraphNodeBlock.vue'
import { useGraphLiveScale } from '@/widgets/work-item-graph/composables/useGraphLiveScale.ts'
import { useLiveWord } from '@/widgets/work-item-graph/composables/useLiveWord.ts'
import type { LiveWork, PlacedNode } from '@/widgets/work-item-graph/utils/graphGeometry.ts'
import { liveMarksAt, workGoesOn } from '@/widgets/work-item-graph/utils/graphLiveWork.ts'
import type { LiveMarks } from '@/widgets/work-item-graph/utils/graphLiveWork.ts'
import { nodeMarkerState } from '@/widgets/work-item-graph/utils/graphNodeMarker.ts'

import BlockedReason from '@/entities/work-item/components/BlockedReason.vue'
import FacetMarks from '@/entities/work-item/components/FacetMarks.vue'
import { vWorkItemTitle } from '@/entities/work-item/components/workItemTitle.ts'
import { useWaitWords } from '@/entities/work-item/composables/useWaitWords.ts'
import { holderRef, printsFacet } from '@/entities/work-item/utils/facets.ts'
import { waitOf } from '@/entities/work-item/utils/taskWork.ts'

import type { ChainGroup } from '@/shared/api/planningChainGroups.ts'
import { plainText } from '@/shared/lib/richText.ts'
import { useSessionNames } from '@/shared/lib/sessionNames.ts'
import { statePresentation } from '@/shared/lib/uiSystem.ts'
import { useStandingName } from '@/shared/lib/useStateName.ts'
import { vTooltip } from '@/shared/ui/tooltipAnchors.ts'

const {
  node,
  ready,
  chainGroup,
  parentReference,
  framed = false,
  live = null,
  marked = false,
  overview = false,
  root = false,
  tabbable = false,
  waitingOn = null,
} = defineProps<{
  node: PlacedNode
  ready: boolean
  recessed: boolean
  /** Where the node stands in the chain the field is scoped to, marked on its edge. */
  chainGroup?: ChainGroup
  /** It stands in a frame, a step above the frame's ground as the frame is above the field's. */
  framed?: boolean
  /** What an agent's session behind it is doing now; none when no session is live. */
  live?: LiveWork | null
  /** In the branch of the chain the card chose, which the field frames and lights. */
  marked?: boolean
  /** The field is zoomed out past reading: the card is its state's colour and its reference. */
  overview?: boolean
  parentReference?: string
  /** The item the chain the field is scoped to grew from. */
  root?: boolean
  /** The field's one Tab stop; the arrows reach every other node. */
  tabbable?: boolean
  /** The reference of an open item that blocks this one, wherever it lives. */
  waitingOn?: string | null
}>()
const emit = defineEmits<{
  /** The card lost focus, to `to`: what takes it, null for nothing on the page. */
  blur: [id: string, to: EventTarget | null]
  focus: [id: string]
}>()
const { t } = useI18n()
const { holderName } = useSessionNames()
const stateName = useStandingName()

/** The marker's state (`nodeMarkerState`); the shared UI system owns its tone. */
const markerState = computed(() => nodeMarkerState(node, ready))

/** What the registry needs beyond the node: what it waits on. */
const facetContext = computed(() => ({ waitingOn }))

/** Workable or waiting, said in words, or nothing when it is neither. */
const readinessLabel = computed(() => {
  if (!node.open) return null
  if (waitingOn) return t('workItem.facet.waiting', { reference: waitingOn })
  return ready ? t('workItem.facet.ready') : null
})
const ownerLabel = computed(() => t(node.open ? 'graph.claimedBy' : 'workItem.previousOwner'))
/**
 * Who the foot names: the claim on open work, and on finished work whoever
 * held it when it closed, since a close ends the claim.
 */
const holder = computed(() => holderRef(node))

/** Why a blocked card stands, in the holder's place: what to do about it is said there. */
const blocked = computed(() => (live ? undefined : node.blocked_reason))
const waitWords = useWaitWords()
/** Why a task at work stands with nobody on it; a blocker the head names is not said again. */
const waits = computed(() => (waitOf(node) === 'blocked' && waitingOn ? '' : waitWords(node)))
const reason = computed(() => blocked.value ?? waits.value)

/**
 * The head reads as every surface reads an item: the kind, the reference, high or
 * urgent, then the state or what stands in its place, which gives way first when
 * the line is full. High and urgent used to wait at the card's foot, the one
 * surface that put the priority after the holder.
 */
const HEAD = ['kind', 'priority'] as const
const STATE = ['state', 'readiness'] as const

/** The field's one Tab stop takes Tab; the arrows reach the rest. */
const tabIndex = computed(() => (tabbable ? 0 : -1))

const liveWord = useLiveWord()

/** What a reader hears for the card: the same facts it shows, the root's mark and live work included. */
const accessibleName = computed(() =>
  [
    `${node.reference} ${node.title}`,
    ...(printsFacet('priority', 'graph', node)
      ? [[t('workItem.priority'), t(`priority.${node.priority}`)].join(' ')]
      : []),
    waitOf(node) ? t('workItem.work.waiting') : stateName(node),
    ...(parentReference ? [`${t('workItem.parent')} ${parentReference}`] : []),
    ...(readinessLabel.value ? [readinessLabel.value] : []),
    ...(node.blocked_reason ? [plainText(node.blocked_reason)] : []),
    ...(waits.value ? [waits.value] : []),
    ...(holder.value ? [`${ownerLabel.value} ${holderName(holder.value)}`] : []),
    ...(live ? [liveWord(live, true)] : []),
    ...(root ? [t('graph.rootLabel')] : []),
  ].join(' · '),
)

/** A block has no words of its own, so its tooltip says what the card would. */
const blockTitle = computed(() => (overview ? accessibleName.value : undefined))

const liveScale = useGraphLiveScale()
/** An agent is working on it now: the card is ringed in the hue of work under way. */
const working = computed(() => workGoesOn(live ?? undefined))
/**
 * The sizes its ring and its block's sign take, in the field's units, for the ring here and
 * the disc in `GraphNodeBlock` to read.
 */
const marksStyle = ({ disc, ringGap, ringWidth }: LiveMarks) => ({
  '--live-ring-gap': `${ringGap}px`,
  '--live-ring-width': `${ringWidth}px`,
  '--live-disc': `${disc}px`,
})
/**
 * Its marks' sizes at this zoom, read only where its ring or its block's sign is drawn, so a
 * zoom re-renders no other card.
 */
const liveStyle = computed(() =>
  working.value || (overview && live) ? marksStyle(liveMarksAt(liveScale.value)) : undefined,
)
</script>

<template>
  <Handle
    id="target"
    class="graph-handle"
    type="target"
    :position="Position.Left"
    :connectable="false"
  />
  <Handle
    id="source"
    class="graph-handle"
    type="source"
    :position="Position.Right"
    :connectable="false"
  />
  <button
    v-tooltip.name="blockTitle"
    class="flow-node-card nopan"
    type="button"
    :data-tone="statePresentation('work-item-node-marker', markerState).tone"
    :class="{
      ready,
      framed,
      'is-terminal': !node.open,
      recessed,
      root,
      overview,
      marked,
    }"
    :aria-label="accessibleName"
    :data-walk-target="node.work_item_id"
    :tabindex="tabIndex"
    :style="liveStyle"
    @focus="emit('focus', node.work_item_id)"
    @blur="(event) => emit('blur', node.work_item_id, event.relatedTarget)"
  >
    <svg
      v-if="working"
      class="flow-node-live-ring"
      aria-hidden="true"
      data-live-ring
    >
      <rect
        class="flow-node-live-ring-stroke"
        data-live-ring-stroke
      />
    </svg>
    <GraphNodeBlock
      v-if="overview"
      :reference="node.reference"
      :marker-state="markerState"
      :chain-group="chainGroup"
      :live="live"
      :root="root"
    />
    <template v-else>
      <span
        v-if="chainGroup"
        class="flow-node-chain"
        aria-hidden="true"
        :data-tone="statePresentation('work-item-chain-group', chainGroup).tone"
      />
      <span class="flow-node-line">
        <span class="flow-node-meta">
          <FacetMarks
            class="flow-node-head"
            surface="graph"
            :item="node"
            :facets="HEAD"
          >
            <span class="flow-node-id">{{ node.reference }}</span>
            <span
              v-if="root"
              class="flow-node-root"
              >{{ t('graph.rootMark') }}</span
            >
          </FacetMarks>
          <FacetMarks
            class="flow-node-state"
            surface="graph"
            :item="node"
            :facets="STATE"
            :context="facetContext"
          />
        </span>
        <span
          v-if="parentReference"
          v-tooltip.detail="{ text: t('workItem.parent'), words: parentReference }"
          class="flow-node-goal one-line"
          >{{ parentReference }}</span
        >
      </span>
      <span
        v-work-item-title="node.title"
        v-tooltip.clipped="node.title"
        class="flow-node-title"
      />
      <BlockedReason
        v-if="reason"
        :reason="reason"
        :waits="!blocked"
        line
      />
      <span
        v-else-if="holder || live"
        class="flow-node-owner"
      >
        <template v-if="holder">
          <span
            v-if="!live"
            v-tooltip.clipped="ownerLabel"
            class="flow-node-owner-state one-line"
            >{{ ownerLabel }}</span
          >
          <span
            v-tooltip.clipped="holderName(holder)"
            class="flow-node-owner-name one-line"
            >{{ holderName(holder) }}</span
          >
        </template>
        <GraphLiveMark
          v-if="live"
          :live="live"
        />
      </span>
    </template>
  </button>
</template>

<style scoped>
.graph-handle {
  opacity: 0;
  pointer-events: none;
}

.flow-node-card {
  /* The live marks' sizes in the field's units, here as they are at zoom 1; a card with live
     work on it writes them over for the zoom (`liveStyle`), and only such a card draws a
     mark that reads them, so no value here follows the zoom. */
  --live-ring-gap: 2px;
  --live-ring-width: 2px;
  --live-disc: 18px;

  position: relative;
  display: grid;
  grid-template-rows: auto minmax(0, 1fr) auto;
  gap: var(--space-2);
  align-content: stretch;
  width: 100%;
  height: 100%;
  padding: var(--space-3);
  border: 1px solid var(--color-rule);
  color: var(--color-text);
  text-align: left;
  background: color-mix(in srgb, var(--color-surface-sheet) 92%, var(--color-surface-recess));
  border-radius: var(--radius-status);

  /* Receding and coming back are eased, so a pointer or the keyboard moving
     from one lineage to the next fades one into the other. */
  transition:
    background-color var(--duration-quick) var(--ease-out),
    opacity var(--duration-quick) var(--ease-out);
  cursor: var(--graph-press-cursor, pointer);

  &.framed {
    background: var(--color-surface-sheet);
  }

  &.is-terminal {
    background: var(--color-surface-recess);
  }

  &.recessed {
    background: var(--color-surface-recess);
  }

  /* The root is what the rest of the chain grew from, so it stands one step
     above the members whatever its state: closed, it would otherwise sink into
     the ground with the closed work around it. */
  &.root {
    background: var(--color-surface-sheet);
  }

  /* A member of the branch the card chose: its edge takes the selection
     accent, so the branch stands out of the field whatever else is lit; the
     parent chip on each card names the branch in words. */
  &.marked {
    border-color: var(--color-accent);
  }

  &:hover {
    background: var(--color-surface-hover);
  }

  /* Keyboard focus is not a hover: the ring says where the keyboard is, and a
     background step alone cannot, because every pointed-at node shows the same
     step. */
  &:focus-visible {
    background: var(--color-surface-hover);
    outline: var(--size-focus-ring) solid var(--color-focus-ring);
    outline-offset: calc(-1 * var(--size-focus-ring));
  }
}

/* The chain marker is a fill on the card's leading edge rather than a border:
   the card's outline stays the one line it draws. */
.flow-node-chain {
  position: absolute;
  inset-block: var(--space-2);
  inset-inline-start: 0;
  width: 3px;
  background: var(--color-text-tertiary);
  border-radius: var(--radius-status);

  &[data-tone='success'] {
    background: var(--color-success);
  }

  &[data-tone='warning'] {
    background: var(--color-warning);
  }

  &[data-tone='info'] {
    background: var(--color-info);
  }

  &[data-tone='danger'] {
    background: var(--color-danger);
  }
}

.flow-node-line {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  gap: var(--space-2);
  align-items: center;
  min-width: 0;
  color: var(--color-text-muted);
  font: var(--font-detail);
}

.flow-node-meta {
  display: flex;
  gap: var(--space-1) var(--space-2);
  align-items: center;
  min-width: 0;
  overflow: hidden;
}

/* The kind, the reference and high or urgent keep their room; the state gives way. */
.flow-node-head {
  display: flex;
  flex: 0 0 auto;
  flex-wrap: nowrap;
  column-gap: var(--space-2);
}

.flow-node-id {
  flex: 0 0 auto;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

/* The state, or what stands in its place, gives way first when the line is full. */
.flow-node-state {
  overflow: hidden;
}

.flow-node-card.recessed .flow-node-title {
  color: var(--color-text-muted);
}

/* Who holds it. Beside live work the row drops «Claimed by»: the live word already
   says a session is at the item, and the word and the name have one line of a card
   between them. Only the name gives way, so whatever the words, some of it stays;
   the accessible name keeps the label and the whole name. */
.flow-node-owner {
  display: inline-flex;
  gap: var(--space-1);
  align-items: center;
  align-self: stretch;
  min-width: 0;
  max-width: 100%;
  min-height: 16px;
  color: var(--color-text-muted);
  font: var(--font-line);
  overflow: hidden;
}

.flow-node-owner-state {
  flex: 0 0 auto;
  font-weight: 400;
}

/* The holder's name gives way to the live word beside it; the card's
   accessible name keeps it whole. */
.flow-node-owner-name {
  flex: 1 1 auto;
}

/* The root's mark: a word, so it reads without the colour, on the fill the
   parent chip uses, in the full text tone so it outranks that chip. */
.flow-node-root {
  flex: 0 0 auto;
  padding: var(--space-hair) var(--space-1);
  color: var(--color-text);
  font-weight: 600;
  white-space: nowrap;
  background: var(--color-control-surface);
  border-radius: var(--radius-status);
}

.flow-node-goal {
  max-width: 80px;
  padding: var(--space-hair) var(--space-1);
  font-variant-numeric: tabular-nums;
  background: var(--color-control-surface);
  border-radius: var(--radius-status);
}

.flow-node-title {
  display: -webkit-box;
  align-self: center;
  font: var(--font-name);
  overflow-wrap: anywhere;
  overflow: hidden;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  transition: color var(--duration-quick) var(--ease-out);
}

/* The overview: a card too small to read becomes a block of its state's colour
   — the key's dot, grown to the card — with its reference on it. This is a
   chain view's colour by progress, at a zoom where
   nothing else on the card survives. Finished work keeps its colour, quieter,
   as the ground the open work stands on; the root is framed in the text colour,
   so it is found without its word. */
.flow-node-card.overview {
  display: flex;
  align-items: center;
  padding: 0 var(--space-6);
  border-color: transparent;

  &.marked {
    border-color: var(--color-accent);
  }

  &.recessed {
    opacity: 0.55;
  }

  &.root {
    background: var(--color-text);
  }
}

/* The ring round work going on (see the script's head): off the card's edge by its gap, in
   the hue of work under way, round the card's border box, which the card's 1px border is
   inside. Its gap and width are the card's to write (`liveStyle`). It comes first in the
   card, so the block's sign on its corner stands over it.
   The stroke is drawn, not a border: a border's width is cut down to whole pixels of the
   field before the zoom scales it, so a width of 2.9 units drew 2 and came to 1.4px on the
   screen at 0.68 instead of 2. A drawn stroke keeps its fraction. The drawing is the ring's
   whole box, the stroke centred half its width in from the box's edge; it reaches past the
   card, so the base rule that holds a drawing inside its container does not hold it. */
.flow-node-live-ring {
  position: absolute;
  inset-block-start: calc(-1px - var(--live-ring-gap) - var(--live-ring-width));
  inset-inline-start: calc(-1px - var(--live-ring-gap) - var(--live-ring-width));
  inline-size: calc(100% + 2 * (1px + var(--live-ring-gap) + var(--live-ring-width)));
  max-inline-size: none;
  block-size: calc(100% + 2 * (1px + var(--live-ring-gap) + var(--live-ring-width)));
  overflow: visible;
  pointer-events: none;
}

.flow-node-live-ring-stroke {
  x: calc(var(--live-ring-width) / 2);
  y: calc(var(--live-ring-width) / 2);
  rx: calc(var(--radius-status) + var(--live-ring-gap) + var(--live-ring-width) / 2);
  width: calc(100% - var(--live-ring-width));
  height: calc(100% - var(--live-ring-width));
  fill: none;
  stroke: var(--color-info);
  stroke-width: var(--live-ring-width);
}

@media (prefers-reduced-motion: reduce) {
  .flow-node-card,
  .flow-node-title {
    transition: none;
  }
}

/* In a forced palette the ring takes the colour the palette keeps for what is picked out,
   as a live line does, so it stays told from the card's own edge. */
@media (forced-colors: active) {
  .flow-node-live-ring {
    forced-color-adjust: none;
  }

  .flow-node-live-ring-stroke {
    stroke: Highlight;
  }
}
</style>
