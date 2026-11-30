<script setup lang="ts">
/**
 * A card zoomed out past reading: a block of its state's colour — the key's
 * dot, grown to the card — with its reference on it. A chain view colours it
 * by progress, as the card's branch map does, at a zoom where nothing else on
 * the card survives. The root is framed in the text colour, so it is found
 * without its word.
 *
 * A block with live work on it carries the session's sign its card draws (`SessionSign`,
 * held still), on a disc of the sheet's ground on the block's lower end corner, and says
 * which in `data-live`. A held block is the colour of work under way, so the colour alone
 * cannot tell a task being worked on from one a session only holds: the sign does, at a zoom
 * where the card's word is gone, and the ring the card draws round work going on
 * (`GraphNodeCard`) says it besides. The disc keeps one size on the screen, 18px, down to
 * about a third; farther out it stays 56 of the field's units and shrinks with the block
 * (`liveMarksAt`, whose size the card writes as `--live-disc`). Its centre stands on the
 * block's bottom edge and its end edge on the block's end, so it stands under the reference
 * and takes none of its room; its lower half reaches 28 below the block, over the ring of a
 * card under it by 8 units at most.
 *
 * Out past the zoom where the reference, the ring and the disc are all too small to tell
 * work going on from a hold (`workFillsAt`), the fill tells it outside a chain: a block with
 * work going on is filled in the hue of work under way whatever its state, and a held block
 * with none goes muted, that hue at under half its strength over the card's ground. The
 * block says which in `data-fill`, `working` or `held`, and says nothing nearer in, where
 * its state's colour stands. Only such a block reads that zoom (`useGraphWorkFills`). A
 * chain's colours are its places in the chain, not holds, and stay as they are.
 *
 * The reference is grown to read at this zoom, and held to what the block has room
 * for, so a long one stands whole at a smaller size rather than running off the edge.
 */
import { computed, onMounted, ref, useTemplateRef, watch } from 'vue'

import { useGraphWorkFills } from '@/widgets/work-item-graph/composables/useGraphLiveScale.ts'
import type { LiveWork } from '@/widgets/work-item-graph/utils/graphGeometry.ts'
import { NODE_WIDTH } from '@/widgets/work-item-graph/utils/graphGeometry.ts'
import { signOf, workGoesOn } from '@/widgets/work-item-graph/utils/graphLiveWork.ts'

import type { ChainGroup } from '@/shared/api/planningChainGroups.ts'
import { statePresentation } from '@/shared/lib/uiSystem.ts'
import type { SemanticStatePair } from '@/shared/lib/uiSystem.ts'
import SessionSign from '@/shared/ui/SessionSign.vue'

const {
  markerState,
  reference,
  chainGroup,
  live = null,
  root = false,
} = defineProps<{
  /** The card's marker, which colours the block outside a chain. */
  markerState: Extract<SemanticStatePair, { dimension: 'work-item-node-marker' }>['state']
  reference: string
  /** Where the card stands in the chain the field is scoped to, which colours it there. */
  chainGroup?: ChainGroup
  /** What an agent's session behind the card is doing now; none when no session is live. */
  live?: LiveWork | null
  root?: boolean
}>()

/** What the card's padding in the overview leaves of its width (`GraphNodeCard`). */
const REFERENCE_ROOM = NODE_WIDTH - 48
const REFERENCE_LARGEST = 2.2

const sign = computed(() => (live ? signOf(live) : null))

const fills = useGraphWorkFills()
/**
 * What the fill says far out (see the script's head), or null where the state's colour
 * stands. The zoom is read last, so a block that is neither held nor worked on never reads it.
 */
const fill = computed<'working' | 'held' | null>(() => {
  if (chainGroup) return null
  if (workGoesOn(live ?? undefined)) return fills.value ? 'working' : null
  return markerState === 'claimed' && fills.value ? 'held' : null
})
/** The fill's word, said only where the fill says something: nearer in the attribute is absent. */
const fillWord = computed(() => fill.value ?? undefined)
/** The block's colour outside a chain: the hue of work under way where its fill says work, else its state's. */
const markerTone = computed(() =>
  fill.value === 'working' ? 'info' : statePresentation('work-item-node-marker', markerState).tone,
)
const label = useTemplateRef<HTMLElement>('reference-label')
const scale = ref(REFERENCE_LARGEST)

/** A transform leaves the layout's width as it was, so this reads the unscaled text. */
function fitReference() {
  const width = label.value?.offsetWidth ?? 0
  scale.value = width > 0 ? Math.min(REFERENCE_LARGEST, REFERENCE_ROOM / width) : REFERENCE_LARGEST
}

onMounted(fitReference)
watch(() => reference, fitReference, { flush: 'post' })
</script>

<template>
  <span class="flow-node-overview">
    <i
      v-if="chainGroup"
      class="flow-node-dot"
      :class="{ root }"
      :data-tone="statePresentation('work-item-chain-group', chainGroup).tone"
    />
    <i
      v-else
      class="flow-node-dot"
      :class="{ root }"
      :data-fill="fillWord"
      :data-tone="markerTone"
    />
    <span
      ref="reference-label"
      class="flow-node-overview-reference"
      :style="{ '--overview-reference-scale': scale }"
      >{{ reference }}</span
    >
    <span
      v-if="sign"
      class="flow-node-overview-live"
      aria-hidden="true"
      :data-live="sign"
    >
      <SessionSign
        class="flow-node-overview-live-sign"
        :sign="sign"
        still
      />
    </span>
  </span>
</template>

<style scoped>
.flow-node-overview {
  display: contents;
}

.flow-node-dot {
  position: absolute;
  inset: 0;
  background: var(--color-text-tertiary);
  border-radius: var(--radius-status);

  &.root {
    inset: var(--space-2);
  }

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

  /* A hold with no work going on, far out: the hue of work under way, muted over the card's
     ground (see the script's head). */
  &[data-fill='held'] {
    background: color-mix(in srgb, var(--color-info) 45%, transparent);
  }
}

/* Drawn in the field's own space, which the camera scales down: the type ramp's
   largest step, scaled with the drawing rather than set off the ramp. */
.flow-node-overview-reference {
  --overview-reference-scale: 2.2;

  position: relative;
  color: var(--color-text-on-action);
  font: var(--font-drawer-title);
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
  transform: scale(var(--overview-reference-scale));
  transform-origin: left center;
}

/* The sign of live work, its centre on the block's bottom edge and its end edge on the
   block's end (see the script's head). Its size is the card's to write, and only a card with
   live work on it writes it. */
.flow-node-overview-live {
  --overview-live-size: var(--live-disc, 18px);

  position: absolute;
  inset-block-end: calc(var(--overview-live-size) / -2);
  inset-inline-end: 0;
  display: grid;
  place-items: center;
  inline-size: var(--overview-live-size);
  block-size: var(--overview-live-size);
  background: var(--color-surface-sheet);
  border-radius: 50%;
}

/* The glyph at the card's own 14px in the disc's 18px. */
.flow-node-overview-live-sign {
  inline-size: 78%;
  block-size: 78%;
}
</style>
