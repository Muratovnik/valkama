<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'

import { useEventListener, useResizeObserver } from '@vueuse/core'

import { useScrolledPast } from '@/shared/lib/useScrolledPast.ts'
import { wholeLineOffset } from '@/shared/ui/textClip.ts'
import { vTooltip } from '@/shared/ui/tooltipAnchors.ts'
import VIcon from '@/shared/ui/VIcon.vue'

const props = defineProps<{
  closeLabel: string
  title: string
  /** What the `action` slot stands in for: it shows as this starts to scroll out. */
  actionAnchor?: HTMLElement | null
  embedded?: boolean
  /** The record has not been read, so there is no head yet: no title, no facts. */
  headless?: boolean
  /** The host is about to put the reader back at a place; the scroller shows after that. */
  holding?: boolean
}>()
const emit = defineEmits<{ close: [] }>()

/**
 * Three parts, and only one of them moves. The bar never moves and has one height:
 * who the record is on its left, the controls on its right. Under it stands whatever
 * has to be answered or read wherever the reader is. Everything else is one scroller,
 * natively, 1:1: the title, the facts, the tabs, the content.
 *
 * A record's properties have a slot of their own (`properties`, `data-drawer-properties`), under
 * the title at every width, and scroll with the rest.
 *
 * No layout here depends on where the scroller stands. The tabs stick to its top, and
 * the bar answers the head leaving with two fades and no reflow: the title takes the
 * identity's place once the big title has passed under the bar, and the action fades
 * in beside the controls as the scroller begins to clip its anchor. Both have their room
 * from the start, so that nothing moves when they arrive. It used to be one head outside
 * the scroller with two layouts flipped at the first scrolled pixel, and each thing
 * that flip took from under a reader — a press, a focus, a position — had its own
 * repair. A tall pinned head ate the drawer, which is what the flip was for; a bar and
 * one row of tabs pin less than it did.
 *
 * The bar's controls, including Close in standalone drawers, stand in `data-drawer-controls`: the first of
 * them is the first control a Tab into the drawer reaches. Within `data-overlay-scroller`,
 * `data-drawer-tabs` marks the strip that can cover a focused control in the section below it.
 * `data-drawer-head` holds the title and facts that may come back into view above a short section.
 */
const frame = ref<HTMLElement | null>(null)
const bar = ref<HTMLElement | null>(null)
const body = ref<HTMLElement | null>(null)
const lead = ref<HTMLElement | null>(null)
const name = ref<HTMLElement | null>(null)
const tabs = ref<HTMLElement | null>(null)
const content = ref<HTMLElement | null>(null)

const titlePast = useScrolledPast(name, body)
const { start: actionAway } = useScrolledPast(() => props.actionAnchor, body)

// Changing sections may leave only the last lines of a long name above the tabs.
// Keep the tabs under the pointer and the name in the bar until it is whole again.
// Where most of the name still shows it needs no second one over it.
const keepTitle = ref(false)
watch(titlePast.start, (clipped) => {
  if (!clipped) keepTitle.value = false
})
function holdTitle() {
  const [box, view] = [name.value, body.value].map((part) => part?.getBoundingClientRect())
  keepTitle.value = Boolean(box && view && box.bottom - view.top < box.height / 2)
}
const titleAway = computed(() => titlePast.end.value || (keepTitle.value && titlePast.start.value))

/**
 * What a press went down on stays until the press ends. A fade that began under it took
 * the click away: `visibility` waits for the fade to end, so the release landed on the
 * bar and the press did nothing. The bar keeps where it stood when the press went down
 * and answers the scroller once the press is over. Both ends are heard on the window
 * before anything under it can stop them, or one stopped release would hold the bar.
 */
const pressedAs = ref<{ actionAway: boolean; titleAway: boolean } | null>(null)
const away = computed(
  () => pressedAs.value ?? { titleAway: titleAway.value, actionAway: actionAway.value },
)
useEventListener(
  window,
  'pointerdown',
  ({ target }: PointerEvent) => {
    if (target instanceof Node && bar.value?.contains(target))
      pressedAs.value = { titleAway: titleAway.value, actionAway: actionAway.value }
  },
  { capture: true },
)
const pressOver = () => {
  pressedAs.value = null
}
useEventListener(window, ['pointerup', 'pointercancel'], pressOver, { capture: true })
// The window's own blur, a release it will never hear; not an element's, which the
// press itself causes when it takes focus.
useEventListener(window, 'blur', pressOver)

/**
 * Whatever is scrolled into view comes to rest under the tabs, not behind them, and whatever
 * the content keeps stuck at the top of the scroller stands under them too (`--size-stuck-top`).
 */
const tabsHeight = ref(0)
useResizeObserver(tabs, (entries) => {
  tabsHeight.value = entries[0]?.borderBoxSize[0]?.blockSize ?? 0
})
// The observer first answers at the next paint, and a host may scroll before that.
watch(tabs, (element) => (tabsHeight.value = element?.getBoundingClientRect().height ?? 0), {
  flush: 'post',
})

/** Where the tabs stick: from here down they stand at the scroller's top. */
function stuckFrom() {
  return (content.value?.offsetTop ?? 0) - tabsHeight.value
}

/**
 * To the start of the content, for a host that swaps what it shows. One position shared
 * by every tab opened the next tab wherever the last one had been read to — the
 * Relations heading above the fold, the newest event below it. Keep the tabs in place
 * unless a fully visible head and its tabs take up more than half of the reading area.
 * Tuck that head under the bar. Once the reader has scrolled the head, preserve their
 * position, including when a short section has let the tabs come part of the way back.
 */
async function scrollToContent() {
  const scroller = body.value
  if (!scroller || !content.value) return
  if (scroller.scrollTop > 0) {
    scroller.scrollTo({ top: Math.min(scroller.scrollTop, stuckFrom()) })
    // A shorter section lets the head come part of the way back.
    await nextTick()
    holdTitle()
    return
  }
  // A short section shrinks the scroller to its contents. Judge both how much
  // of the reading area the head takes and how far it can move in the new
  // section, once v-show has taken the old one out of the layout.
  await nextTick()
  if (scroller !== body.value || !content.value) return
  // A destination in the new section (for example a waiting question)
  // may already have scrolled into view. Keep that more precise position.
  if (scroller.scrollTop > 0) return
  if (content.value.offsetTop <= scroller.clientHeight / 2) return
  const start = stuckFrom()
  const end = scroller.scrollHeight - scroller.clientHeight
  const top = lead.value && end > 0 && end < start ? wholeLineOffset(lead.value, end) : start
  scroller.scrollTo({ top })
}

/**
 * The keyboard reaching a stuck tab, from anywhere: the content, the head or the tab
 * beside it. A browser scrolls to show what the keyboard reaches, and this one takes a
 * stuck element for where it stands unstuck, so each step along the tabs took the place
 * up by half a window, and four steps unfolded the head. Focus arrives after that scroll
 * and before any paint, so what the key left is put back there. Tabs that were not stuck
 * may be below the fold, and those the browser is right to bring into view.
 */
let placeAtTab = 0
useEventListener(
  frame,
  'keydown',
  (event: KeyboardEvent) => {
    if (event.key === 'Tab') placeAtTab = body.value?.scrollTop ?? 0
  },
  { capture: true },
)

function holdPlace({ target }: FocusEvent) {
  // A press takes focus here too, with no key before it and no ring.
  if (placeAtTab >= stuckFrom() && target instanceof Element && target.matches(':focus-visible'))
    body.value?.scrollTo({ top: placeAtTab })
}

/**
 * The keys that read scroll what holds focus. From the bar, where a card opened from the
 * board starts, that was nothing, so they go to the scroller, as a press on its text does.
 */
const READING_KEYS = new Set(['ArrowDown', 'ArrowUp', 'End', 'Home', 'PageDown', 'PageUp'])
useEventListener(bar, 'keydown', (event: KeyboardEvent) => {
  if (READING_KEYS.has(event.key)) body.value?.focus({ preventScroll: true })
})

/** For a host about to take away the control that has focus: it stays with the frame. */
function holdFocus() {
  body.value?.focus({ preventScroll: true })
}

// A second press on a task as it opens can land on the host before
// the body is ready. It still owns the same reading keys as the bar.
useEventListener(
  () => frame.value?.parentElement,
  'keydown',
  (event: KeyboardEvent) => {
    if (event.target === event.currentTarget && READING_KEYS.has(event.key)) holdFocus()
  },
)

/** Where the scroller is read to, for a host that will bring the reader back to it. */
function position() {
  return body.value?.scrollTop ?? 0
}

function restore(top: number) {
  body.value?.scrollTo({ top })
}

defineExpose({ holdFocus, position, restore, scrollToContent })
</script>

<template>
  <div
    ref="frame"
    class="drawer-frame"
    :class="{ embedded }"
  >
    <header
      ref="bar"
      class="drawer-frame-bar"
      :class="{ 'title-away': away.titleAway, 'action-away': away.actionAway }"
    >
      <!-- The controls come first in the document and stand at the row's end: focus
           going in reaches the first of them, on a card Back, «…» or Close, and not a fact. -->
      <div
        class="drawer-frame-controls"
        data-drawer-controls
      >
        <slot name="controls" />
        <button
          v-if="!embedded"
          class="drawer-frame-close"
          type="button"
          :aria-label="closeLabel"
          @click="emit('close')"
        >
          <VIcon name="close" />
        </button>
      </div>
      <div
        v-if="$slots.identity"
        class="drawer-frame-identity"
      >
        <slot name="identity" />
      </div>
      <!-- The heading is the one in the scroller; this is the same words kept in sight,
           drawn by the same slot. -->
      <p
        v-tooltip.clipped="title"
        class="drawer-frame-pinned-title one-line"
        aria-hidden="true"
      >
        <slot name="title">{{ title }}</slot>
      </p>
      <div
        v-if="$slots.action"
        class="drawer-frame-action"
      >
        <slot
          name="action"
          :pinned="away.actionAway"
        />
      </div>
    </header>
    <div
      v-if="$slots.notices"
      class="drawer-frame-notices"
    >
      <slot name="notices" />
    </div>
    <div
      ref="body"
      class="drawer-frame-body"
      tabindex="-1"
      :class="{ 'is-holding': holding }"
      :style="{ '--size-stuck-top': `${tabsHeight}px` }"
      data-overlay-scroller
    >
      <div
        v-if="!headless"
        ref="lead"
        class="drawer-frame-lead"
        data-drawer-head
      >
        <div class="drawer-frame-heading">
          <h2
            ref="name"
            class="drawer-frame-name"
          >
            <slot name="title">{{ title }}</slot>
          </h2>
          <div
            v-if="$slots['title-actions']"
            class="drawer-frame-title-actions"
          >
            <slot name="title-actions" />
          </div>
        </div>
        <div
          v-if="$slots.facts"
          class="drawer-frame-facts"
        >
          <slot
            name="facts"
            :pinned="away.actionAway"
          />
        </div>
        <div
          v-if="$slots.properties"
          class="drawer-frame-properties"
          data-drawer-properties
        >
          <slot
            name="properties"
            :pinned="away.actionAway"
          />
        </div>
      </div>
      <div
        v-if="$slots.tabs"
        ref="tabs"
        class="drawer-frame-tabs"
        data-drawer-tabs
        @focusin="holdPlace"
      >
        <slot name="tabs" />
      </div>
      <div
        ref="content"
        class="drawer-frame-content"
      >
        <slot />
      </div>
    </div>
  </div>
</template>

<style scoped>
/* How much of a part of the bar is drawn. Typed, so that it runs from where it stands when the
   reader turns back, and one figure says both how the part looks and whether it can be pressed. */
@property --drawer-part-drawn {
  syntax: '<number>';
  inherits: true;
  initial-value: 1;
}

/* A length, so its `cqi` is counted from the drawer and not from a box inside a section. */
@property --drawer-table-reach {
  syntax: '<length>';
  inherits: true;
  initial-value: 0;
}

/* The drawer is resizable and its width is the workspace's, not the
   viewport's, so what it holds lays itself out against the drawer. */
.drawer-frame {
  /* Its end is nearer than a page's: a drawer is narrow, and its bar holds the way out. */
  --space-drawer-end: max(var(--space-5), calc((100cqi - var(--size-reading-column)) / 2));

  display: grid;
  grid-template-rows: auto auto minmax(0, 1fr);
  min-height: 100%;
  background: var(--color-drawer-ground, var(--color-surface));
  container: drawer / inline-size;

  &.embedded {
    --color-drawer-ground: var(--color-canvas);
  }
}

/* One height whatever it shows. The identity may run under the action's cell, which
   stands empty while the identity is in sight: the title stops short of that cell
   from the start, so the action arrives without cutting a word it had already shown. */
.drawer-frame-bar {
  display: grid;
  grid-template-areas: 'lead action controls';
  grid-template-columns: minmax(0, 1fr) auto auto;
  gap: var(--space-2);
  align-items: center;
  height: calc(var(--size-control-target) + 2 * var(--space-1));
  padding-inline: var(--space-reading-start) var(--space-drawer-end);
}

.drawer-frame-identity {
  grid-row: 1;
  grid-column: lead-start / action-end;
  min-width: 0;
}

.drawer-frame-pinned-title {
  grid-area: lead;
  margin: 0;
  font: var(--font-label);
}

.drawer-frame-action {
  grid-area: action;
}

.drawer-frame-controls {
  display: flex;
  grid-area: controls;
  gap: var(--space-2);
  align-items: center;
}

/* Where the title replaces a reference in the same space, each line gets
   half of the usual fade. The old line leaves before the new one arrives.
   Drawers without a reference still use the whole duration for the title. */
.drawer-frame-bar:has(.drawer-frame-identity) {
  --drawer-phase: calc(var(--duration-surface) / 2);
}

/* The fades, and the only things the scroller's position decides. What is out of sight
   is out of reach too, from the moment it starts to go and until it has come in:
   `visibility` holds until a fade out has ended and turns at the first instant of a fade
   in, so a press went down on what was already leaving, and on what was not there to see
   yet. So `pointer-events` turns at once on the way out, and on the way in a cover over the
   part takes the press until the part is half drawn. The cover reads how much is drawn
   (`--drawer-part-drawn`) and not how long the fade has run: a fade turned back midway runs
   from where it stood and for less time, and `pointer-events` in a transition of its own
   turned after the part had been drawn past its half. A control the keyboard holds stays
   where it is until the keyboard moves on, one a press holds until the press ends, and what
   would stand over it waits. */
.drawer-frame-identity,
.drawer-frame-pinned-title,
.drawer-frame-action {
  --duration-drawer-fade: var(--drawer-phase, var(--duration-surface));

  position: relative;
  opacity: var(--drawer-part-drawn);
  transition:
    --drawer-part-drawn var(--duration-drawer-fade) var(--ease-out),
    visibility var(--duration-drawer-fade) var(--ease-out);
  transition-delay: var(--drawer-phase, 0s), 0s;

  /* Whole under half drawn, nothing from there on. */
  &::after {
    content: '';
    position: absolute;
    inset: 0;
    scale: clamp(0, (0.5 - var(--drawer-part-drawn)) * 100000, 1);
  }
}

.drawer-frame-pinned-title,
.drawer-frame-action,
.title-away .drawer-frame-identity {
  --drawer-part-drawn: 0;

  transition-delay: 0s;
  pointer-events: none;
  visibility: hidden;
}

.title-away .drawer-frame-pinned-title,
.action-away .drawer-frame-action,
.drawer-frame-identity:has(:focus-visible),
.drawer-frame-action:has(:focus-visible) {
  --drawer-part-drawn: 1;

  transition-delay: var(--drawer-phase, 0s), 0s;
  pointer-events: auto;
  visibility: visible;
}

.drawer-frame-bar:has(.drawer-frame-identity :focus-visible) {
  .drawer-frame-pinned-title,
  .drawer-frame-action {
    opacity: 0;
    transition-delay: 0s;
    transition-behavior: normal;
    pointer-events: none;
    visibility: hidden;
  }
}

.drawer-frame-close {
  display: grid;
  place-items: center;
  width: var(--size-control-target);
  height: var(--size-control-target);
  padding: 0;
  border: 1px solid transparent;
  color: var(--color-text-muted);
  background: transparent;
  border-radius: var(--radius-control);
  cursor: pointer;

  &:hover {
    color: var(--color-text);
    border-color: var(--color-rule);
  }
}

/* A refusal of a write far down has to be seen however far down it was made, and a
   question is asked of the reader wherever they stand, so these stay out of the
   scroller. Their height follows what they say, never where the scroller is. */
.drawer-frame-notices {
  display: flex;
  flex-wrap: wrap;
  grid-row: 2;
  gap: var(--space-2);
  padding: var(--space-1) var(--space-drawer-end) var(--space-3) var(--space-reading-start);
}

/* The scrollbar is paid for out of the end inset, so the scroller's content ends
   where the bar's does. Drawn inside a full inset it pushed every row 10px short
   of the close button above it, and the column read as shifted.

   The scroller is the containing block of what is positioned inside it. Without
   that, a visually hidden label far down a long section was placed against the
   drawer instead, stretched the drawer's own scroll area to twice its height,
   and the first `scrollIntoView` scrolled the drawer and left a blank band
   under the body. */
.drawer-frame-body {
  /* Only the control with a visible ring needs room for it. Reserving that room
     on the scroller also moved plain sections and rows pressed at the edge. */
  --size-focus-margin: var(--size-ring-room);

  /* A strip of choices reaches its scroll buttons into the inset its host gives (`ChoiceStrip`),
     and starts where the rows over and under it do, on a phone too. */
  --space-dialog-inset: var(--size-page-inset);
  --space-strip-before: 0px;

  position: relative;

  /* Named, not placed by order: with no notice to stand in the second row, the body took that
     row, as tall as its content, and a short section scrolled inside half an empty card. */
  grid-row: 3;
  min-height: 0;
  overflow-y: auto;
  outline: none;
  scrollbar-gutter: stable;
  scroll-padding-block-start: var(--size-stuck-top);

  &.is-holding {
    opacity: 0;
    pointer-events: none;
  }
}

.drawer-frame-lead,
.drawer-frame-tabs,
.drawer-frame-content {
  padding-inline: var(--space-reading-start) calc(var(--space-drawer-end) - var(--size-scrollbar));
}

.drawer-frame-lead {
  display: grid;
  gap: var(--space-3);
  padding-block: var(--space-1) var(--space-4);
}

.drawer-frame-heading {
  display: flex;
  gap: var(--space-1);
  align-items: flex-start;
}

.drawer-frame-name {
  min-width: 0;
  margin: 0;
  font: var(--font-title);
  letter-spacing: -0.02em;
  overflow-wrap: anywhere;
}

/* A button here stands over the ones of the sections under it and under the bar's, so it is as
   wide as they are; the title's first line keeps its place, whatever the button's height. */
.drawer-frame-title-actions {
  display: flex;
  flex: none;
  margin-block: calc(0.5lh - var(--size-control-height) / 2);
  font: var(--font-title);
}

.drawer-frame-facts {
  min-width: 0;

  /* The host's facts come and go inside it; empty, it would leave a second gap. */
  &:empty {
    display: none;
  }
}

.drawer-frame-properties {
  min-width: 0;
}

/* The content scrolls away behind these and they cover it edge to edge. */
.drawer-frame-tabs {
  position: sticky;
  top: 0;
  z-index: 2;
  padding-block-end: var(--space-3);
  border-bottom: 1px solid var(--color-rule);
  background: var(--color-drawer-ground, var(--color-surface));
}

.drawer-frame-content {
  /* How far a table wider than the text runs on into the margin past its end, clear of the
     drawer's edge and no further than the column a page of figures takes. */
  --drawer-table-reach: clamp(
    0px,
    var(--space-drawer-end) - var(--space-12),
    (var(--size-page-column) - var(--size-reading-column)) / 2
  );

  padding-block: var(--space-6);
}

@container drawer (width < 520px) {
  .embedded > .drawer-frame-bar {
    height: var(--size-control-target);
  }

  .embedded > .drawer-frame-body > .drawer-frame-tabs {
    padding-block-end: var(--space-1);
  }
}
</style>
