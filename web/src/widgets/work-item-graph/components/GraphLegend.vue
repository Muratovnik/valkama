<script setup lang="ts">
/**
 * The key to the field: which place in the chain each marker colour is, and
 * which line is a block and which only context.
 *
 * It stands in the field's strip above the flow rather than in the bar. In the
 * bar it shared one row with the chip, the switch and the frontier count, and at
 * any width under a wide monitor it wrapped — and wrapped again when the closed
 * members brought «Done» into it, pushing the whole field down under the
 * operator's pointer. Off the flow, no node is ever drawn under it.
 *
 * It names only what the field draws. «Done» is the one entry the closed switch
 * adds, so while the chain has closed members its place is kept, unseen, before
 * the others: the switch never moves a word of the key. A fold hides cards, and with
 * them groups, signs and lines, so the places of those the field would draw were every
 * frame open are kept unseen too (`kept`, `keptSigns`, `keepEdges`), and a fold moves no
 * word of the key and no row of its strip either. Zoomed out past reading a block draws the
 * sign its card draws, so a zoom changes no word of the key either. Each group's entry is a
 * `SemanticState` of the `work-item-chain-group` dimension, and says its group in
 * `data-state`.
 *
 * A line live work runs along is named only while something on the field is worked on,
 * and a session's sign (`SessionSign`) only while a card on the field draws it:
 * the same glyph at the same size, held still, with what it means — at work, asking
 * a person in the middle of a turn, waiting with the turn over, holding the item
 * while at work on others, silent for over a day. The card's own word is short, and
 * «спрашивает» and «ждёт» are two waits a reader has to tell apart. Each sign's entry says
 * which sign it names in `data-sign`.
 *
 * Out past the zoom where a block's fill says work going on (`useGraphWorkFills`), a held
 * block with none goes muted (`GraphNodeBlock`), and the key names that fill while a block on
 * the field draws it. Nearer in the word's place is kept, unseen, while one would, so a zoom
 * moves no word of the key: at the key's head, which the key, flush with the strip's end,
 * leaves empty anyway, so the unseen place pulls no word back from that end. Only the key
 * reads that zoom, and changes once, where it crosses. A forced palette clears a held block to
 * its ground as it clears any other, so there the key has no muted fill to name.
 *
 * The dots that run along a live line are named beside it, and the chevrons that say which
 * way every line runs beside the lines: each sample is the mark as the field draws it, a dot on
 * a live line and a chevron on a block's. Out past the zoom at which a block's fill says work
 * going on, the field draws neither (`useGraphCameraRest`), and their words keep their places
 * unseen, so that zoom moves no word of the key either.
 *
 * A link whose far end lies in a space the read could not read is not drawn, and the key
 * says so, by the space's key where the link names it (`unread`). That entry is a fact
 * about the field rather than a key to a mark, so a screen reader hears it, as it hears
 * none of the others.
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
  /** The chain has closed members, so «Done» may come and go: its place is kept. */
  keepDone: boolean
  /**
   * The one state a group's members share, said in the group's place as the
   * card's chain section and the board's column say it; null keeps the group's word.
   */
  names: Readonly<Record<ChainGroup, string | null>>
  /** A drawn card would go muted far out. */
  holds?: boolean
  /** A link the field would draw were every frame open: the lines' place is kept. */
  keepEdges?: boolean
  /** The groups whose place is kept beside those drawn, in the order the key runs. */
  kept?: readonly ChainGroup[]
  /** A card the field would draw were every frame open would: the word's place is kept. */
  keptHolds?: boolean
  /** The signs whose place is kept beside those drawn, in the order the key names them. */
  keptSigns?: readonly LiveSign[]
  /** Some live work on the field goes on now, so its line is drawn live. */
  moving?: boolean
  /** The sessions' signs the cards on the field draw, in the order the key names them. */
  signs?: readonly LiveSign[]
  /** The spaces whose links the read could not read, by key; `''` for one nothing names. */
  unread?: readonly string[]
}>()
const { t } = useI18n()
const fills = useGraphWorkFills()
/** The camera stands so far out that the field draws no dot and no chevron. */
const { far } = useGraphCameraRest()

const unreadWords = computed(() =>
  (props.unread ?? []).map((key) =>
    key ? t('graph.frame.unread', { key }) : t('graph.frame.unreadUnnamed'),
  ),
)

/** Done leads, as on the card's map: what is finished, then what is under way, then ahead. */
const entries = computed(() => {
  const shown = new Set(props.groups)
  const places = props.kept ?? props.groups
  const open = places.filter((group) => group !== 'done')
  const done =
    shown.has('done') || places.includes('done') || props.keepDone
      ? [{ group: 'done' as const, shown: shown.has('done') }]
      : []
  return [...done, ...open.map((group) => ({ group, shown: shown.has(group) }))]
})

/** The signs named, each with whether a drawn card shows it or only its place is kept. */
const signEntries = computed(() => {
  const shown = new Set(props.signs ?? [])
  return (props.keptSigns ?? props.signs ?? []).map((sign) => ({ sign, shown: shown.has(sign) }))
})
/** The lines' place is kept while a fold hides every line the field would draw. */
const edgesHeld = computed(() => !props.hasEdges && Boolean(props.keepEdges))
/** The muted fill's word: named while a block draws it, its place kept while one would. */
const holdEntry = computed(() =>
  props.holds || props.keptHolds ? { shown: Boolean(props.holds) && fills.value } : null,
)
</script>

<template>
  <div
    v-if="
      entries.length ||
      hasEdges ||
      edgesHeld ||
      moving ||
      signEntries.length ||
      holdEntry ||
      unreadWords.length
    "
    class="graph-legend"
  >
    <span
      v-if="holdEntry"
      class="graph-legend-item graph-legend-hold"
      aria-hidden="true"
      :class="{ held: !holdEntry.shown }"
      ><i class="fill muted" />{{ t('graph.legendHeldFill') }}</span
    >
    <span
      v-for="words in unreadWords"
      :key="words"
      class="graph-legend-item graph-legend-unread"
      >{{ words }}</span
    >
    <SemanticState
      v-for="entry in entries"
      :key="entry.group"
      aria-hidden="true"
      class="graph-legend-state"
      dimension="work-item-chain-group"
      :class="{ held: !entry.shown }"
      :state="entry.group"
      :label="names[entry.group] ?? t(`workItem.chain.group.${entry.group}`)"
    />
    <template v-if="hasEdges || edgesHeld">
      <span
        class="graph-legend-item"
        aria-hidden="true"
        :class="{ held: edgesHeld }"
        ><i class="stroke solid" />{{ t('graph.edgeBlocks') }}</span
      >
      <span
        class="graph-legend-item"
        aria-hidden="true"
        :class="{ held: edgesHeld }"
        ><i class="stroke dashed" />{{ t('graph.edgeDiscovered') }}</span
      >
    </template>
    <span
      v-if="moving"
      aria-hidden="true"
      class="graph-legend-item"
      ><i class="stroke live" />{{ t('graph.edgeLive') }}</span
    >
    <span
      v-if="moving"
      aria-hidden="true"
      class="graph-legend-item graph-legend-flow"
      :class="{ held: far }"
      ><i class="stroke live flow"><b class="flow-dot" /></i>{{ t('graph.edgeFlow') }}</span
    >
    <span
      v-if="hasEdges || edgesHeld"
      aria-hidden="true"
      class="graph-legend-item graph-legend-chevron"
      :class="{ held: edgesHeld || far }"
      ><i class="stroke solid chevron" />{{ t('graph.edgeChevron') }}</span
    >
    <span
      v-for="entry in signEntries"
      :key="entry.sign"
      class="graph-legend-item graph-legend-sign"
      aria-hidden="true"
      :class="{ held: !entry.shown }"
      :data-sign="entry.sign"
      ><SessionSign
        :sign="entry.sign"
        still
      />{{ t(`graph.legendSign.${entry.sign}`) }}</span
    >
  </div>
</template>

<style scoped>
/* The key sets no ground or inset of its own: on the field's strip its last word ends where
   the strip's content does, as the layout's status at the strip's start begins there, and
   the options under a phone-wide bar give it the ground it stands on there (`GraphBar`). */
.graph-legend {
  display: flex;
  flex-wrap: wrap;
  gap: 0 var(--space-4);
  justify-content: flex-end;
  align-items: center;
  color: var(--color-text-muted);
  font: var(--font-count);
}

/* Kept, not drawn: the place «Done» takes when the closed members are shown, and
   the place of what a fold hides. */
.held {
  visibility: hidden;
}

.graph-legend-item {
  display: inline-flex;
  gap: var(--space-2);
  align-items: center;
  min-height: 24px;
  white-space: nowrap;
}

/* What the field could not draw, said in the text's ink and allowed to wrap on a phone. */
.graph-legend-unread {
  color: var(--color-text);
  white-space: normal;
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
