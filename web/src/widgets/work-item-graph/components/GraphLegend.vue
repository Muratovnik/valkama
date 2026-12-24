<script setup lang="ts">
/**
 * The key to the field, behind the bar's «i»: which place in the chain each marker colour is,
 * which line is a block and which only context, and what each session's sign means.
 *
 * It names only what the field draws now, each beside the mark as the field draws it: the same
 * dot, line, chevron or glyph at the same size, held still. A line live work runs along is named
 * only while something on the field is worked on, and a session's sign (`SessionSign`) only while
 * a card on the field draws it. The card's own word is short, and «asks» and «waits» are two waits
 * a reader has to tell apart.
 *
 * Out past the zoom where a block's fill says work going on (`useGraphWorkFills`), a held block
 * with none goes muted (`GraphNodeBlock`), and the key names that fill; past it the field draws no
 * dot and no chevron (`useGraphCameraRest`), and the key does not name them. A forced palette
 * clears a held block to its ground as it clears any other, so there the key has no muted fill.
 *
 * Each group's entry says its group in `data-state`, and each sign's which sign it names in
 * `data-sign`.
 */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import { useGraphCameraRest } from '@/widgets/work-item-graph/composables/useGraphCameraRest.ts'
import { useGraphWorkFills } from '@/widgets/work-item-graph/composables/useGraphLiveScale.ts'

import type { ChainGroup } from '@/shared/api/planningChainGroups.ts'
import type { LiveSign } from '@/shared/lib/liveSign.ts'
import SemanticState from '@/shared/ui/SemanticState.vue'
import SessionSign from '@/shared/ui/SessionSign.vue'

const props = defineProps<{
  /** The chain groups the field draws. */
  groups: readonly ChainGroup[]
  hasEdges: boolean
  /** A drawn card goes muted far out. */
  holds: boolean
  /** Some live work on the field goes on now, so its line is drawn live. */
  moving: boolean
  /**
   * The one state a group's members share, said in the group's place as the
   * card's chain section and the board's column say it; null keeps the group's word.
   */
  names: Readonly<Record<ChainGroup, string | null>>
  /** The numbers in the bar count items of other spaces too. */
  shared: boolean
  /** The sessions' signs the cards on the field draw, in the order the key names them. */
  signs: readonly LiveSign[]
}>()
const { t } = useI18n()
const fills = useGraphWorkFills()
/** The camera stands so far out that the field draws no dot and no chevron. */
const { far } = useGraphCameraRest()

/** Done leads, as on the card's map: what is finished, then what is under way, then ahead. */
const entries = computed(() => [
  ...props.groups.filter((group) => group === 'done'),
  ...props.groups.filter((group) => group !== 'done'),
])
</script>

<template>
  <div class="graph-legend">
    <ul
      v-if="entries.length || (holds && fills)"
      class="graph-legend-group"
    >
      <li
        v-for="group in entries"
        :key="group"
      >
        <SemanticState
          class="graph-legend-state"
          dimension="work-item-chain-group"
          :state="group"
          :label="names[group] ?? t(`workItem.chain.group.${group}`)"
        />
      </li>
      <li
        v-if="holds && fills"
        class="graph-legend-item graph-legend-hold"
      >
        <i class="fill muted" />{{ t('graph.legendHeldFill') }}
      </li>
    </ul>
    <ul
      v-if="hasEdges || moving"
      class="graph-legend-group"
    >
      <template v-if="hasEdges">
        <li
          class="graph-legend-item"
          data-line="solid"
        >
          <i class="stroke solid" />{{ t('graph.edgeBlocks') }}
        </li>
        <li
          class="graph-legend-item"
          data-line="dashed"
        >
          <i class="stroke dashed" />{{ t('graph.edgeDiscovered') }}
        </li>
        <li
          v-if="!far"
          class="graph-legend-item"
          data-line="chevron"
        >
          <i class="stroke solid chevron" />{{ t('graph.edgeChevron') }}
        </li>
      </template>
      <template v-if="moving">
        <li
          class="graph-legend-item"
          data-line="live"
        >
          <i class="stroke live" />{{ t('graph.edgeLive') }}
        </li>
        <li
          v-if="!far"
          class="graph-legend-item"
          data-line="flow"
        >
          <i class="stroke live flow"><b class="flow-dot" /></i>{{ t('graph.edgeFlow') }}
        </li>
      </template>
    </ul>
    <ul
      v-if="signs.length"
      class="graph-legend-group"
    >
      <li
        v-for="sign in signs"
        :key="sign"
        class="graph-legend-item"
        :data-sign="sign"
      >
        <SessionSign
          :sign="sign"
          still
        />{{ t(`graph.legendSign.${sign}`) }}
      </li>
    </ul>
    <p
      v-if="shared"
      class="graph-legend-note"
    >
      {{ t('graph.countPopulation') }}
    </p>
  </div>
</template>

<style scoped>
.graph-legend {
  display: grid;
  gap: var(--space-4);
  font: var(--font-line);
}

.graph-legend-group {
  display: grid;
  padding: 0;
  margin: 0;
  list-style: none;
}

/* A mark's room is the widest mark's, a line's sample, so the words start at one edge. */
.graph-legend-item {
  display: grid;
  grid-template-columns: 18px minmax(0, 1fr);
  gap: var(--space-2);
  align-items: center;
  min-height: 24px;
}

.graph-legend-note {
  margin: 0;
  color: var(--color-text-muted);
}

/* Each sample in its line's colour (`GraphField`): a block's, and a context line's quieter one. */
.stroke {
  width: 18px;
  border-top: 2px solid var(--color-graph-line);

  &.dashed {
    border-top-color: var(--color-graph-line-muted);
    border-top-style: dashed;
  }

  /* A live line as it stands still: wider, in the hue of work under way. */
  &.live {
    border-top-width: 3px;
    border-top-color: var(--color-info);
  }
}

/* A dot on a live line, as one runs along it (`GraphLiveFlow`): 6px in the hue of work under
   way, ringed in the field's ground, its centre on the stroke's middle. */
.flow {
  position: relative;
}

.flow-dot {
  position: absolute;
  inset-block-start: -4.5px;
  inset-inline-start: calc(50% - 3px);
  inline-size: 6px;
  block-size: 6px;
  background: var(--color-info);
  border-radius: 50%;
  box-shadow: 0 0 0 1.5px var(--color-surface-recess);
}

/* A chevron on a block's line, as the field draws one (`GraphEdge`): its arms reach 5px back
   and 5px across from its point, 1.5px wide in the line's colour; the two sides of a square
   turned an eighth of a turn draw it, its middle on the stroke's. A border takes whole pixels,
   1.5px drawn as 1, so the square is drawn a third larger with 2px sides and scaled to three
   quarters round its middle, which stays where a 7px square's would. */
.chevron {
  position: relative;

  &::after {
    content: '';
    position: absolute;
    inset-block-start: calc(-1px - 7px / 1.5);
    inset-inline-start: calc(7px - 7px / 1.5);
    box-sizing: border-box;
    inline-size: calc(7px / 0.75);
    block-size: calc(7px / 0.75);
    border: solid var(--color-graph-line);
    border-width: 2px 2px 0 0;
    transform: rotate(45deg) scale(0.75);
  }
}

/* A block's fill as a hold with no work going on draws it far out (`GraphNodeBlock`): the hue
   of work under way, muted. */
.fill {
  inline-size: 12px;
  block-size: 12px;
  border-radius: var(--radius-status);

  &.muted {
    background: var(--color-info);
    opacity: 0.45;
  }
}

/* A forced palette draws the field's lines in colours of its own (`GraphField`): a block in the
   text's, a context line in the one kept for what is quieter, a live line in the one kept for
   what is picked out. The key's samples take the same, so each matches the line it names. */
@media (forced-colors: active) {
  .graph-legend-hold {
    display: none;
  }

  .stroke {
    border-top-color: CanvasText;
    forced-color-adjust: none;

    &.dashed {
      border-top-color: GrayText;
    }

    &.live {
      border-top-color: Highlight;
    }
  }

  .flow-dot {
    background: Highlight;
    box-shadow: 0 0 0 1.5px Canvas;
    forced-color-adjust: none;
  }

  .chevron::after {
    border-color: CanvasText;
  }
}
</style>
