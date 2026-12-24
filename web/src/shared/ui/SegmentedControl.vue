<script setup lang="ts" generic="T extends string">
/**
 * One control for "pick one of a few visible alternatives".
 *
 * Four screens had grown their own: the planning view switch, two chart view
 * switches, and the session group filter. They agreed on nothing — border
 * radius, active treatment, height and keyboard behavior all differed — because
 * nothing owned the answer. A pressed segment is a lighter ground and a heavier
 * label, never the accent color: the accent means selection of an object, and
 * spending it on a view preference makes both meanings weaker.
 *
 * To the keyboard and a screen reader it is a radio group, the pattern for one choice of
 * a few (WAI-ARIA APG): Tab reaches the group once, on the chosen segment, and the arrows,
 * Home and End move focus and the choice together. It was a group of pressed buttons
 * before, each its own Tab stop, and the arrows a radio group answers to did nothing.
 *
 * A row that switches what a panel shows — a card's sections, Settings' sections, an
 * editor's Write and Preview — is tabs in that pattern, not a value: given `tabs`, the row is
 * a tab list, each segment a tab naming the panel it shows (`TabPanel` names it back), and
 * only Left, Right, Home and End move along it. Where a panel shows at once the arrows show
 * it as they reach its tab; where showing one starts work that takes a while (`manual`),
 * they move focus only, and Enter or Space shows it. A filter or a view of the same content
 * stays a radio group: picking one changes a value and no panel takes the tab's name.
 *
 * A radio group may hold no value yet, as a point of a review nobody has decided (`null`): no
 * segment is pressed, Tab stops on the first and chooses nothing, and an arrow or a press is
 * what chooses. A segment can say more about itself to a reader (`describedBy`), as Accept does
 * when choosing it opens a field below.
 *
 * A segment may also open something of its own (`opens`), as a period of the reader's own opens its
 * days: a chevron after its words says so, and `press` tells the host of every press, the chosen
 * segment's among them. The arrows choose as they walk and are no press, so they open nothing.
 *
 * A host that gives the row a line of its own makes it its line's width with a class on the
 * tag, and shares that width among the segments by `--segmented-option-grow`.
 *
 * A row that may be wider than what holds it, as a settings row's choice (`SettingsRow`'s
 * `wide`), Settings' sections, or the periods of a page's bar (`PeriodBar`), says so (`wrap`):
 * it stays one line
 * where that line holds it, and where it does not its segments stand in columns of one width,
 * as wide as what holds it, on the fewest lines the room allows, a line short of the others
 * only the last (`segmentColumns`). Each host used to state the wrap and only some the sharing:
 * on a phone the scope choice of Participation stood its two segments 135 and 110px wide on
 * lines of 240. Each line then shared its own room, and the set's four broke their two lines
 * 17px apart; the periods, wrapped by their bar, stood three over two at 390px.
 *
 * A segment's words stay on one line: a host that scrolls the row, as a card's sections, or that
 * lays its bar out by the row's whole width, as the Analytics periods, reads that width. Wrapped
 * for every row, the card's sections stopped overrunning the phone they scroll across.
 * Where a wrapped row's column is narrower than a segment's words, as a space's key of eight
 * letters is in Participation's scope choice on a phone, they end in an ellipsis by the one-line
 * labels' rule and are whole in the segment's hint and its name: kept on one line and uncut, the
 * words ran past their segment's edge. A host that draws the segment (`option`) keeps its own.
 *
 * A segment may say more than its label: the `option` slot draws what it holds, and `tile`
 * makes each a block of its own, its words at rest in the page's type, the row as many tiles
 * to a line as fit — the Analytics figures, each the measure its charts show. The segment's
 * words are still its name, so a tile says in words whatever it draws.
 */
import { computed, ref } from 'vue'

import SemanticState from '@/shared/ui/SemanticState.vue'
import type { TabIds } from '@/shared/ui/tabIds.ts'
import { vTooltip } from '@/shared/ui/tooltipAnchors.ts'
import { useSegmentColumns } from '@/shared/ui/useSegmentColumns.ts'
import VIcon from '@/shared/ui/VIcon.vue'

// The segment shape stays inline: naming it would have to be exported for the
// generic component's own declaration, and an export nothing imports is dead
// weight the dead-code gate is right to reject.
const props = withDefaults(
  defineProps<{
    label: string
    modelValue: T | null
    options: readonly {
      label: string
      value: T
      describedBy?: string
      disabled?: boolean
      /** Draw this icon in place of the label. The label remains its name and hint. */
      icon?: string
      /** A press on the segment opens something of the host's, which a chevron says. */
      opens?: boolean
      /** A document tab that stays at the row's start while the others scroll under it. */
      pinned?: boolean
      /** Something new behind the segment, in words: a dot marks it and its hint says them. */
      signal?: string
      /** What the label leaves unsaid, as what its number counts: its hint and its description. */
      title?: string
    }[]
    /** Whether the arrows show a tab's panel as they reach it, or Enter does. */
    activation?: 'automatic' | 'manual'
    /**
     * `inline` rides a row of icon buttons: an editor's toolbar, at their 28px. `tile` draws
     * each segment as a block of the `option` slot's content. Document tabs share the
     * host grid with their close actions, which stay outside the tab list.
     */
    size?: 'default' | 'compact' | 'inline' | 'tile' | 'document'
    /** The ids that make the row a tab list over the panel it shows. */
    tabs?: TabIds | null
    /** Where one line cannot hold the row, its segments wrap and share each line evenly. */
    wrap?: boolean
  }>(),
  { size: 'default', tabs: null, activation: 'automatic', wrap: false },
)

const emit = defineEmits<{
  /** A segment pressed by the pointer, Enter or Space, whether or not it was chosen already. */
  'press': [value: T, segment: HTMLElement]
  'update:modelValue': [value: T]
}>()
const slots = defineSlots<{
  /** What a segment holds; its label by default. */
  option?: (scope: {
    chosen: boolean
    index: number
    option: { label: string; value: T }
  }) => unknown
}>()

/**
 * What a segment's hint says: its signal or its title, and its label whole while that is cut. A host's
 * drawing keeps its own words.
 */
function segmentHint(option: { label: string; signal?: string; title?: string }) {
  return { text: option.signal ?? option.title, words: slots.option ? null : option.label }
}

/** The segment the model is currently on, which the marks, the Tab stop and the keys ask about. */
function isCurrent(option: { value: T }) {
  return option.value === props.modelValue
}

/** A heavier stroke is the icon equivalent of the chosen text's weight. */
function iconStroke(option: { value: T }) {
  return isCurrent(option) ? 2.4 : 1.8
}

function select(option: { value: T; disabled?: boolean }) {
  if (option.disabled || isCurrent(option)) return
  emit('update:modelValue', option.value)
}

function press(option: { value: T; disabled?: boolean }, event: MouseEvent) {
  select(option)
  if (!option.disabled) emit('press', option.value, event.currentTarget as HTMLElement)
}

const track = ref<HTMLElement | null>(null)
/** The columns of a wrapped row, or null while it stands on one line. */
const columns = useSegmentColumns(
  track,
  () => props.wrap,
  () => props.options.map((option) => option.label).join('\n'),
)
const columned = computed(() => columns.value !== null)
const columnsStyle = computed(() =>
  columns.value === null ? undefined : { '--segmented-columns': columns.value },
)

/** A tab list over a panel, or a radio group of values. */
const groupRole = computed(() => (props.tabs ? 'tablist' : 'radiogroup'))

/** What a segment is to a screen reader: a tab naming the panel it shows, or a radio. */
function segmentRole(option: { value: T }) {
  const { tabs } = props
  if (!tabs) return { 'role': 'radio', 'aria-checked': isCurrent(option) }
  // Only the panel shown is in the page, so only its tab points at it.
  const shown = isCurrent(option)
  return {
    'id': tabs.tab(option.value),
    'role': 'tab',
    'aria-selected': shown,
    'aria-controls': shown ? tabs.panel(option.value) : undefined,
  }
}

/** The one Tab stop: the chosen segment, or the first that can be chosen when it cannot. */
const stop = computed(() => {
  const current = props.options.find((option) => isCurrent(option) && !option.disabled)
  return (current ?? props.options.find((option) => !option.disabled))?.value
})
function tabStop(option: { value: T }) {
  return option.value === stop.value ? 0 : -1
}

const STEPS: Record<string, (at: number, last: number) => number> = {
  ArrowRight: (at) => at + 1,
  ArrowDown: (at) => at + 1,
  ArrowLeft: (at) => at - 1,
  ArrowUp: (at) => at - 1,
  Home: () => 0,
  End: (_, last) => last,
}
/** A row of tabs is walked along the row; Up and Down are the page's. */
const ACROSS = new Set(['ArrowDown', 'ArrowUp'])

/** The next segment that can be chosen in the key's direction, around the ends. */
function step(key: string, from: number) {
  const last = props.options.length - 1
  const forward = key === 'ArrowRight' || key === 'ArrowDown' || key === 'Home'
  let at = STEPS[key]?.(from, last) ?? from
  for (let tried = 0; tried <= last; tried += 1) {
    at = (at + last + 1) % (last + 1)
    if (!props.options[at]?.disabled) return at
    at += forward ? 1 : -1
  }
  return from
}

function move(event: KeyboardEvent) {
  if (!Object.hasOwn(STEPS, event.key) || event.altKey || event.ctrlKey || event.metaKey) return
  if (props.tabs && ACROSS.has(event.key)) return
  const segment = event.currentTarget as HTMLButtonElement
  const segments = [...(segment.parentElement?.querySelectorAll('button') ?? [])]
  const from = segments.indexOf(segment)
  if (from < 0) return
  event.preventDefault()
  const to = step(event.key, from)
  // Without a scroll: a host that scrolls the row (the card's sections) brings the segment
  // into it, and a browser asked to show a segment stuck to the top of its scroller moves
  // the scroller to where the segment would stand unstuck.
  segments[to]?.focus({ preventScroll: true })
  const option = props.options[to]
  if (option && !(props.tabs && props.activation === 'manual')) select(option)
}

/** Text and icon choices use the same keyboard model. Only their hint and drawing differ. */
function segmentAttrs(option: (typeof props.options)[number], index: number) {
  return {
    ...segmentRole(option),
    'class': [
      'segmented-option',
      {
        active: isCurrent(option),
        opens: option.opens,
        pinned: option.pinned,
        signalled: option.signal,
      },
    ],
    // A tab can only stick within its own cell, so a pinned one is given the rest of the row.
    'style':
      props.size === 'document'
        ? { gridColumn: option.pinned ? `${index + 1} / -1` : index + 1 }
        : undefined,
    'tabindex': tabStop(option),
    'disabled': option.disabled,
    'aria-describedby': option.describedBy,
    'onClick': (event: MouseEvent) => press(option, event),
    'onKeydown': move,
  }
}
</script>

<template>
  <div
    ref="track"
    class="segmented"
    :role="groupRole"
    :class="[`size-${size}`, { wrap, columns: columned }]"
    :data-wrapped="columns"
    :style="columnsStyle"
    :aria-label="label"
  >
    <template
      v-for="(option, index) in options"
      :key="option.value"
    >
      <button
        v-if="option.icon && !slots.option"
        v-tooltip.name="option.label"
        v-bind="segmentAttrs(option, index)"
        type="button"
        class="segmented-icon reach-box reach reach-room"
      >
        <VIcon
          aria-hidden="true"
          :name="option.icon"
          :size="18"
          :stroke-width="iconStroke(option)"
        />
        <span class="visually-hidden">{{ option.label }}</span>
      </button>
      <button
        v-else
        v-tooltip.detail="segmentHint(option)"
        v-bind="segmentAttrs(option, index)"
        type="button"
      >
        <slot
          name="option"
          :index="index"
          :option="option"
          :chosen="isCurrent(option)"
        >
          <span class="segmented-words one-line">{{ option.label }}</span>
        </slot>
        <VIcon
          v-if="option.opens"
          class="segmented-opens"
          name="chevron-down"
          :size="14"
        />
        <SemanticState
          v-if="option.signal"
          class="segmented-signal"
          dimension="integration-health"
          state="degraded"
          variant="dot"
          label=""
          aria-hidden="true"
        />
      </button>
    </template>
  </div>
</template>

<style scoped src="./reach.css"></style>

<style scoped>
/* The track is a recessed ground and nothing more: its tone against the
   surface around it is the whole boundary. A track that was also outlined
   said the same thing twice, one hard divide on top of another.

   The track owns the row height and the segments are derived from it. It used
   to be the other way round — a 44px segment inside a 2px inset — so the track
   stood 48px next to a 44px button and the two never lined up in any toolbar
   they shared. A control that wraps another control cannot size the inner one
   and stay the same height as its neighbours. */
.segmented {
  /* The pressed segment's weight, which a wrapped row's columns are measured in as well. */
  --segmented-chosen-weight: 600;

  /* The least room a wrapped row's column leaves on each side of its centred words. */
  --segmented-column-padding: var(--space-3);

  /* The room a compact segment keeps on each side of its words. */
  --space-segment-inset: var(--space-3);

  /* How many columns a wrapped row stands in; the row's own style says, once it is measured. */
  --segmented-columns: 1;

  display: inline-flex;
  flex: 0 0 auto;
  gap: var(--space-half);
  min-height: var(--size-control-height);
  padding: var(--space-half);
  background: var(--color-surface-muted);
  border-radius: var(--radius-control);

  /* A forced palette clears this ground too, and with it the one boundary the segments
     share, so the ones not pressed read as words; the track takes an edge, as `VButton` does. */
  @media (forced-colors: active) {
    outline: 1px solid ButtonText;
    outline-offset: -1px;
  }
}

/* In the segment's own padding, so the row is measured and laid out by its words alone. */
.segmented-option.signalled {
  position: relative;
}

.segmented .segmented-signal {
  position: absolute;
  inset-block: 0;
  inset-inline-end: calc(var(--space-2) - var(--space-half));
  min-height: 0;
}

/* A segment subtracts the track's inset, so the track keeps its exact declared height.
   `compact`, for a control that rides a chart header, takes a narrower inset at that
   same height: switches of one level stand level with each other. */
.segmented-option {
  flex-grow: var(--segmented-option-grow, 0);
  min-height: calc(var(--size-control-height) - 2 * var(--space-half));
  padding: 0 var(--space-5);
  border: 0;
  color: var(--color-text-muted);
  font: var(--font-name);
  white-space: nowrap;
  background: transparent;

  /* A corner drawn inside another corner is the outer one less the space
     between them, or the two curves run at different speeds and the gap
     between them thins at the diagonal. Derived rather than measured, so the
     track can change radius without leaving this behind at six pixels. */
  border-radius: calc(var(--radius-control) - var(--space-half));
  cursor: pointer;
}

/* The chevron stands in the segment's own end padding, close to the words it is about. Words that
   name a period to the minute at both its ends are cut past this width, or the one a host short
   of room gives (`--segmented-opens-words`), whole in their hint. */
.segmented-option.opens {
  display: inline-flex;
  gap: var(--space-1);
  justify-content: center;
  align-items: center;

  .segmented-words {
    max-inline-size: var(--segmented-opens-words, 14rem);
  }
}

.segmented-opens {
  flex: none;
}

/* The words a segment draws by default, as wide as the segment's room: a column narrower than
   them cuts them (`one-line`) instead of letting them run past the segment's edge. */
.segmented-words {
  display: block;
}

.segmented.size-compact .segmented-option {
  padding: 0 var(--space-segment-inset);
}

.segmented.size-inline {
  min-height: var(--size-control-inline);

  .segmented-option {
    min-height: calc(var(--size-control-inline) - 2 * var(--space-half));
    padding: 0 var(--space-2);
  }
}

/* A sign alone has no words to widen its press, so where a finger presses it is as wide as the
   target, its neighbour standing too close to reach over, and reaches past the track's height,
   which the row keeps (`reach.css`). */
.segmented .segmented-option.segmented-icon {
  display: grid;
  place-items: center;
  min-inline-size: max(var(--size-control-height), var(--reach-target));
  padding: 0;
}

/* Each segment a tile: the row a grid of as many to a line as fit, each tile its words in the
   page's type from its own start, as tall as the tallest of its line. A tile's least is 13.5rem:
   the Analytics panel beside its rail at 1280px leaves each of three tiles about 216px, where 14rem
   stood them two over one, and 13.5rem still holds a figure of 124px beside the least trend. */
.segmented.size-tile {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 13.5rem), 1fr));
  gap: var(--space-3);
  padding: 0;
  background: transparent;

  .segmented-option {
    display: grid;
    gap: var(--space-1);
    align-content: start;
    min-height: 0;
    padding: var(--space-3) var(--space-4);
    font: var(--font-detail);
    text-align: start;
    white-space: normal;
    border-radius: var(--radius-control);

    &:not(.active, :hover) {
      background: var(--color-surface-muted);
    }
  }
}

/* A row that may be wider than what holds it (`wrap`) wraps only where one line cannot hold
   it. On one line the track is as wide as its segments and leaves none to share. Until its
   columns are worked out, as where nothing lays the page out, each wrapped line's segments
   grow into the room it leaves. */
.segmented.wrap {
  flex-wrap: wrap;
  max-inline-size: 100%;

  .segmented-option {
    flex-grow: 1;
  }
}

/* Wrapped, the row stands in columns of one width (`useSegmentColumns`) across what holds it,
   each centring its words: a grid, so a last line short of the others keeps its segments under
   the columns above instead of growing them into the room it leaves, and a rounding never sends
   a line's last segment to the next. */
.segmented.wrap.columns {
  display: grid;
  grid-template-columns: repeat(var(--segmented-columns), minmax(0, 1fr));
  inline-size: 100%;

  .segmented-option {
    min-width: 0;
    padding-inline: calc(var(--segmented-column-padding));
  }
}

/* A segment not pressed takes the hovered ground under the pointer as well as the main ink,
   a step under the pressed one's, and nothing moves. The ink alone was a step of grey on two
   short words, which a reader pointing at «Agent» in Participation did not see change; a tile's
   words keep their own inks, so on a tile the ground was all that changed. */
.segmented-option:hover:not(:disabled, .active) {
  color: var(--color-text);
  background: var(--color-surface-hover);
}

.segmented-option.active {
  color: var(--color-text);
  font-weight: var(--segmented-chosen-weight);
  background: var(--color-surface-active);

  /* A forced palette clears that ground and repaints the word, and the weight alone does
     not tell two short words apart. So the pressed segment takes the palette's own pair,
     as a pressed chip does, and chooses its own ring since it is out of the palette's reach. */
  @media (forced-colors: active) {
    color: HighlightText;
    background: Highlight;
    forced-color-adjust: none;

    &:focus-visible {
      /* Leave a band of the selected fill outside the ring, even at a scroll edge. */
      outline-color: HighlightText;
      outline-offset: calc(-2 * var(--size-focus-ring));
    }
  }
}

.segmented-option:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.segmented-option:focus-visible {
  outline: var(--size-focus-ring) solid var(--color-focus-ring);
  outline-offset: calc(-1 * var(--size-focus-ring));
}

.segmented.size-document {
  display: grid;
  grid-area: 1 / 1 / 2 / -1;
  grid-template-columns: subgrid;
  column-gap: var(--space-half);
  min-height: max(var(--size-control-height), var(--reach-target));
  padding: 0;
  background: transparent;
  border-radius: 0;

  .segmented-option {
    grid-row: 1;
    min-width: 0;
    min-height: 0;
    padding-inline: var(--space-3) var(--space-document-end);
    text-align: start;
    border-radius: var(--radius-control) var(--radius-control) 0 0;

    &.pinned {
      position: sticky;
      inset-inline-start: 0;
      z-index: 1;
      justify-self: start;
      inline-size: max-content;
      max-inline-size: var(--size-pinned-tab);

      &:not(.active, :hover) {
        background: var(--color-navigation);
      }
    }

    &.active {
      background: var(--color-canvas);

      @media (forced-colors: active) {
        background: Highlight;
      }
    }
  }
}
</style>
