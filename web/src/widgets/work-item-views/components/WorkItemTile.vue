<script setup lang="ts">
/**
 * One work item as a sheet: its reference, its title, and only the facts that
 * change what a reader would do next.
 *
 * The first line is the item's head and what stops it: a kind glyph when it is
 * not a plain task, the reference, a priority glyph when the priority is not the
 * ordinary medium — the order every surface reads an item in (`drawHead`) — and
 * on the right only what to know before taking it: an outcome already written on a task
 * nobody holds, «⚑ Есть итог», an open blocker, «⛔ MAIN-12», or, on a tile that stands ready and
 * that the queue would still not give, a sign and a word for why, «✋ ждёт ответа», the
 * whole sentence its name (`withheld`). It never wraps; a mark short of room keeps its glyph. On a board by goal, a tile of work under a stage names that
 * stage on its second line, one line in the reference's tone, since the lane names
 * only the goal. Below it the title, at most three lines, with no hint beside
 * it: one hung over the whole sheet and stood over the tile's top edge, saying again
 * the words the sheet shows. While the clamp cuts it, its whole words are laid over
 * those lines instead, while the pointer rests on those lines, never on the rest of the
 * sheet, and on the focus a key brings the open target (`v-tooltip.clipped`); the card says
 * it whole. Under the title of a blocked task stands why, two lines of it, from what was written
 * as it was blocked (`BlockedReason`): the column says only that it is. A task at work that nobody
 * works on says on the same line what it waits for (`useWaitWords`), and a ready one what a watch brought while nobody held it (`useOutcomeWords`). The label line offers the full set in place when any chip would
 * be cut. The executor is the
 * glyph of the client that holds it, then what that client's session is doing, as
 * the side panel draws it (`SessionSign`): one ring whose inside says the state, an
 * arc that turns while it works on the item, a question while it asks a person, a
 * check while it waits with its turn over, a pause while it works on others. A
 * stale claim's glyph takes the stale tone, and a claim no session stands behind
 * draws nothing.
 * The hover names who holds it and says the rest: the name and «Захват устарел» as
 * words were the longest things on the sheet after its title, and the card and the
 * hover card say both in full.
 *
 * Three tones rank what is on it, and only one thing leads: the title in the
 * full ink at the row-title weight; the holder and what stops the work in the
 * muted ink, as are the labels on their faces. The reference uses tertiary ink. A finished tile's
 * title takes the muted ink too, so a column of a thousand closed items does not
 * stand level with the work still open, and so does a ready tile the queue holds back:
 * the norm of a ready column is work the queue gives.
 *
 * The registry omits default values. When there is no exception to name,
 * the head has room to name low priority beside its arrow.
 *
 * The last line (`data-tile-facts`) holds the time of the last activity at its start and, at its
 * end, the executor and the conditions.
 *
 * The title opens the sheet. Tab reaches the current tile's time control
 * and, while focus is inside the tile, its label buttons.
 */
import { computed, h, ref, useId, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'

import BlockedReason from '@/entities/work-item/components/BlockedReason.vue'
import { drawHead, drawMarks } from '@/entities/work-item/components/drawMarks.ts'
import WorkItemTiming from '@/entities/work-item/components/WorkItemTiming.vue'
import { vWorkItemTitle } from '@/entities/work-item/components/workItemTitle.ts'
import { useLabelFit } from '@/entities/work-item/composables/useLabelRoom.ts'
import { useMarkWords } from '@/entities/work-item/composables/useMarkWords.ts'
import { useOutcomeWords } from '@/entities/work-item/composables/useOutcomeWords.ts'
import { useWaitWords } from '@/entities/work-item/composables/useWaitWords.ts'
import { surfaceMarks } from '@/entities/work-item/utils/facets.ts'
import type { FacetContext, FacetId } from '@/entities/work-item/utils/facets.ts'
import { blockerApart } from '@/entities/work-item/utils/taskWork.ts'
import { heldBack } from '@/entities/work-item/utils/withheld.ts'
import { EMPTY_WORK_FILTER } from '@/entities/work-item/utils/workFilter.ts'
import type { WorkFilter, WorkFilterToken } from '@/entities/work-item/utils/workFilter.ts'

import type { LiveWork } from '@/shared/api/liveWorkModel.ts'
import type { WorkItemBrief } from '@/shared/api/planningModel.ts'
import { vTooltip } from '@/shared/ui/tooltipAnchors.ts'

const props = withDefaults(
  defineProps<{
    item: WorkItemBrief
    /** The filter in force, so a chip already in it offers to come out. */
    filter?: WorkFilter
    /** The element that says how focus moves between tiles from the keyboard. */
    hintId?: string
    /** What an agent's session is doing on the item now, or nothing. */
    live?: LiveWork | null
    /** This card is visible in the adjoining workspace pane. */
    opened?: boolean
    /** The stage it stands under, which its second line names; nothing where the lane says it. */
    stage?: WorkItemBrief | null
    /** The open target is its stack's Tab stop (0), or reached by the arrows (-1). */
    tabStop?: 0 | -1
    /** The reference of an open item this one waits on, or nothing. */
    waitingOn?: string | null
  }>(),
  {
    filter: () => EMPTY_WORK_FILTER,
    opened: false,
    hintId: undefined,
    live: null,
    stage: null,
    tabStop: 0,
    waitingOn: null,
  },
)

// The stack's Tab stop and its hint belong to the open target, not to
// the sheet around it.
const emit = defineEmits<{
  filter: [token: WorkFilterToken]
  keydown: [event: KeyboardEvent]
  open: [reference: string]
}>()
const open = () => emit('open', props.item.reference)
/** data-board-tile names the painted sheet. Its open target is current only in the adjoining pane. */
const current = computed(() => (props.opened ? 'true' : undefined))

const { locale, t } = useI18n()
const id = useId()

/** The runs of the tile, in reading order; the registry decides each mark. */
const LEAD: readonly FacetId[] = ['kind', 'priority']
const EXCEPTIONS: readonly FacetId[] = ['readiness', 'outcome']
const LABELS: readonly FacetId[] = ['labels']
const FACTS: readonly FacetId[] = ['holder', 'steps']

/** The runs are drawn here as plain elements: a tile holds three or four, a board hundreds. */
const words = useMarkWords()
const context = computed<FacetContext>(() => ({
  live: props.live,
  waitingOn: blockerApart(props.item, props.waitingOn),
}))
const leadRun = computed(() => {
  const marks = surfaceMarks('tile', props.item, context.value, LEAD)
  return exceptions.value
    ? marks
    : marks.map((mark) =>
        mark.facet === 'priority' && mark.value === 'low'
          ? { ...mark, form: 'glyph-word' as const }
          : mark,
      )
})
const exceptionRun = computed(() => surfaceMarks('tile', props.item, context.value, EXCEPTIONS))
const factRun = computed(() => surfaceMarks('tile', props.item, context.value, FACTS))
/** The number the head holds between its marks: read by the open target, not twice. */
const referenceNode = () =>
  h('span', { 'class': 'tile-reference', 'aria-hidden': 'true' }, props.item.reference)

/** The chips keep one line: as many as it has room for, and a disclosure for the rest. */
const room = useLabelFit(useTemplateRef<HTMLElement>('labelLine'), {
  context: () => ({}),
  enabled: () => (props.item.labels?.length ?? 0) > 0,
  item: () => props.item,
  surface: () => 'tile',
  words,
})
const entered = ref(false)
const expanded = ref(false)
const labelRun = computed(() =>
  surfaceMarks(
    'tile',
    props.item,
    {
      ...(room.value === undefined ? {} : { labelRoom: room.value }),
      labelsExpanded: expanded.value,
    },
    LABELS,
  ),
)

/**
 * What the chips say. A line's first reading changes its room and rarely its
 * chips, and a board's lines are all read in one frame; the runs keep what they
 * drew unless what they say has changed, so that frame redraws almost nothing.
 */
const labelKey = computed(() =>
  labelRun.value.map((mark) => mark.value).join(String.fromCodePoint(0)),
)

const exceptions = computed(() => exceptionRun.value.length > 0)

/** The head names its marks to the open target only when it has any beside the reference. */
const leadId = computed(() => (leadRun.value.length ? `${id}-lead` : undefined))
const exceptionsId = `${id}-exceptions`
const stageId = `${id}-stage`
const stageWords = computed(() =>
  props.stage
    ? t('workItem.grouped.stage', { reference: props.stage.reference, title: props.stage.title })
    : '',
)
const reasonId = `${id}-reason`
const waitWords = useWaitWords()
const waits = computed(() => waitWords(props.item))
const outcomes = useOutcomeWords()
/** Why the task stands: blocked, or at work with nobody on it; or what came to a ready one. */
const outcome = computed(() =>
  props.item.blocked_reason || waits.value ? undefined : outcomes.newest(props.item),
)
const reason = computed(() => props.item.blocked_reason ?? (waits.value || outcome.value?.words))
const factsId = `${id}-facts`
const timingId = `${id}-timing`
/**
 * The title is the target's name; the priority and the kind, what stops the
 * work and who holds it are read after it, then the stack's hint about moving
 * it.
 */
const describedBy = computed(() => {
  const ids = [
    leadId.value ?? '',
    props.stage ? stageId : '',
    exceptions.value ? exceptionsId : '',
    reason.value ? reasonId : '',
    props.item.timing ? timingId : '',
    factRun.value.length ? factsId : '',
    props.hintId ?? '',
  ].filter(Boolean)
  return ids.length ? ids.join(' ') : undefined
})
</script>

<template>
  <div
    class="work-item-tile"
    :data-board-tile="item.reference"
    :class="{ finished: !props.item.open, withheld: heldBack(props.item), opened: props.opened }"
    @focusin="entered = true"
    @focusout="entered = false"
  >
    <span class="tile-line">
      <component
        :is="drawHead(leadRun, { surface: 'tile', words }, [referenceNode()])"
        :id="leadId"
        v-memo="[leadRun, locale, props.item.reference]"
        class="tile-lead"
        @click="open"
      />
      <component
        :is="drawMarks(exceptionRun, { fold: true, surface: 'tile', words })"
        v-if="exceptions"
        :id="exceptionsId"
        v-memo="[exceptionRun, locale]"
        class="tile-exceptions"
        @click="open"
      />
    </span>
    <span
      v-if="props.stage"
      :id="stageId"
      class="tile-stage one-line"
      >{{ stageWords }}</span
    >
    <!-- A hint on the open target itself would hide the details it describes on focus.
         Keep the title above its stretched pointer box so the words own the hint. -->
    <button
      class="tile-open"
      type="button"
      :tabindex="props.tabStop"
      :aria-describedby="describedBy"
      :aria-current="current"
      @click="open"
      @keydown="emit('keydown', $event)"
    >
      <span class="visually-hidden">{{ `${props.item.reference} ` }}</span>
      <strong
        v-work-item-title="props.item.title"
        v-tooltip.clipped="props.item.title"
        class="tile-title"
      />
    </button>
    <BlockedReason
      v-if="reason"
      :id="reasonId"
      class="tile-reason"
      :reason="reason"
      :waits="!props.item.blocked_reason"
      :outcome="outcome?.how"
    />
    <span
      v-if="props.opened"
      class="tile-opened"
      >{{ t('workItem.openedBeside') }}</span
    >
    <component
      :is="
        drawMarks(labelRun, {
          filter: props.filter,
          filterable: true,
          fit: !expanded,
          labels: { entered, expanded, toggle: () => (expanded = !expanded) },
          onFilter: (token) => emit('filter', token),
          surface: 'tile',
          tabbable: false,
          words,
        })
      "
      v-if="labelRun.length"
      ref="labelLine"
      v-memo="[labelKey, entered, expanded, props.filter, locale]"
      class="tile-labels"
    />
    <span
      v-if="item.timing || factRun.length"
      class="tile-foot"
      data-tile-facts
    >
      <WorkItemTiming
        v-if="item.timing"
        :id="timingId"
        class="tile-timing"
        :timing="item.timing"
        :tab-stop="props.tabStop"
        in-line
      />
      <component
        :is="drawMarks(factRun, { surface: 'tile', words })"
        v-if="factRun.length"
        :id="factsId"
        v-memo="[factRun, locale]"
        class="tile-facts"
      />
    </span>
  </div>
</template>

<style scoped>
/* A sheet, not a card in a frame: one tonal step above the ground it lies on,
   and no outline. The column already draws itself; a border here would be the
   third rectangle in a row. It is the ground the open target is stretched over,
   so it is what a drag picks up and what a click anywhere on it opens. */
.work-item-tile {
  /* A grid track is min-content wide unless told otherwise, and the min-content
     of a row of labels is those labels at full length — so the tile laid itself
     out wider than its own box and clipped the result inside its padding. */
  position: relative;
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--space-1);
  padding: var(--space-2) var(--space-3);
  background: var(--color-surface-sheet);
  border-radius: var(--radius-card);

  &:hover,
  &:has(.tile-open:focus-visible) {
    background: var(--color-surface-hover);
  }

  &.opened {
    background: var(--color-surface-active);
  }

  /* A forced palette clears the ground that was all its edge, and a column of tiles read
     as one run of text. The palette's ink draws the edge as a border. */
  @media (forced-colors: active) {
    border: 1px solid currentcolor;
  }

  /* The ring is drawn around the sheet, inside it. A tile fills the width of a
     column that clips its overflow, so a ring drawn outside lost both its sides
     there, and its top or bottom too wherever a scroll left the tile against
     the edge. In a forced palette the edge stays and the ring stands 2px inside
     it in the colour of what is chosen: on the edge, in the edge's ink, it only
     made the line thicker. */
  &:has(.tile-open:focus-visible) {
    outline: var(--size-focus-ring) solid var(--color-focus-ring);
    outline-offset: calc(-1 * var(--size-focus-ring));

    @media (forced-colors: active) {
      outline-color: Highlight;
      outline-offset: calc(-1 * (var(--space-hair) + var(--space-half) + var(--size-focus-ring)));
    }
  }

  &:is(.finished, .withheld) .tile-open {
    color: var(--color-text-muted);
  }
}

.tile-opened {
  color: var(--color-text-muted);
  font: var(--font-detail);
}

/* Identity and exceptions on one line that never wraps: the reference keeps
   its width, and the exceptions on the right give way first. The gap is the
   one a glyph keeps from its word inside a mark, so the glyphs and the
   reference read as one run. */
.tile-line {
  display: flex;
  gap: var(--space-1);
  align-items: center;
  min-width: 0;
  color: var(--color-text-tertiary);
  font: var(--font-detail);
}

/* The stage, in the reference's tone and size: it says where the work stands, as the
   reference says which it is, and gives way to the title. */
.tile-stage {
  color: var(--color-text-tertiary);
  font: var(--font-line);
}

/* The glyphs and a folded exception say on hover what they stand for; both
   come before the open target, which would otherwise lie over them and take
   the pointer. A press on them, or on the reference between them, opens the
   card all the same. */
.tile-lead,
.tile-exceptions,
.tile-reason,
.tile-timing {
  position: relative;
  z-index: 1;
  cursor: pointer;
}

/* The glyphs and the reference between them keep the line's own gap: the wider
   one between marks was room between the 28px pointer boxes they no longer have.
   The head keeps its width, and the exceptions give way.

   The reference is set in the line's own figures, as the blocker's reference at
   its end is. Tabular figures line digits up in a column, and nothing here is one:
   the glyphs before a reference vary from tile to tile, and what follows it stands
   at the line's end. They cost a four-digit reference six pixels, which is the
   difference in a desktop column between a blocker's reference shown whole and
   folded to its glyph, where the key is three letters; a longer key still folds,
   as any exception short of room does. The head keeps the line's tertiary ink for
   it, and its glyphs take their own. */
.tile-line > .tile-lead {
  display: flex;
  flex: 0 0 auto;
  flex-wrap: nowrap;
  column-gap: var(--space-1);
  max-width: 100%;
  color: var(--color-text-tertiary);
  white-space: nowrap;
}

.tile-exceptions {
  flex: 0 1 auto;
  min-width: 0;
  margin-inline-start: auto;
  overflow: hidden;
}

/* The title is the open target, and its box is stretched over the whole sheet,
   so the sheet opens wherever it is clicked; the filter buttons beside it lie
   above that box. The box says how far the pointer reaches, not how tall the
   title stands: with a control's height from the base rule, a title of one line
   stood in the middle of two. */
.tile-open {
  display: block;
  min-block-size: 0;
  padding: 0;
  border: 0;
  color: var(--color-text);
  text-align: start;
  background: none;
  cursor: pointer;

  &::after {
    content: '';
    position: absolute;
    inset: 0;
    border-radius: var(--radius-card);
  }

  /* The sheet draws the ring, around all of it rather than around the title. */
  &:focus-visible {
    outline: none;
  }
}

/* Three lines at most: a title of eight lines made the tile the tallest thing
   in its column. While they cut it, its whole words are laid over them, and the
   card says it whole. */
.tile-title {
  position: relative;
  z-index: 1;
  display: -webkit-box;
  font: var(--font-name);
  overflow-wrap: anywhere;
  overflow: hidden;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 3;
}

/* The time, who holds the work and its conditions share one line. The time gives way first, and
   the marks keep the line's end, where the conditions of a column's tiles stand under each other.
   The room over the line keeps the time's target clear of the labels'. */
.tile-foot {
  display: flex;
  gap: var(--space-2);
  align-items: center;
  min-inline-size: 0;
  margin-block-start: var(--space-1);
}

/* Centre, not baseline: a flex box hands its baseline to its first item, and
   a glyph is a box rather than a line of text, so baseline alignment drags the
   text beside it off the row they share. */
.tile-facts {
  display: flex;
  flex: none;
  flex-wrap: nowrap;
  align-items: center;
  margin-inline-start: auto;
}
</style>
