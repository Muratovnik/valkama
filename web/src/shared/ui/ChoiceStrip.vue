<script setup lang="ts">
/**
 * A row of choices that scrolls sideways where its room is narrower than it. Its choices are the
 * buttons the slot holds; `chosen` is the place of the one chosen among them.
 *
 * A strip cut by its width fades out at each end where a choice is cut, and at no other. A
 * scrollbar alone did not say so: an overlay one shows only while the strip moves. Each cut end
 * also has a chevron that scrolls the row without choosing a tab. It sits outside the scrolling
 * box, in the overlay's inset, so a cut choice is still pressable. Where the inset is too small,
 * the frame keeps the extra room at both ends while the row overflows its original width.
 * The fade and chevrons follow the cut: scrolling away the row's inset alone hides nothing.
 *
 * The one chosen is brought into the row whenever it changes and whenever the strip or its row
 * changes width, and so is each one the keyboard reaches, which the browser leaves where it is
 * while a sliver of it shows, and the one a press focused once the press is over. One already in
 * sight and clear of the fade stays where it is; one that is not is brought in as far as the fade
 * is wide, so its words stand clear of it, and the first and the last go to the row's ends, which
 * no fade covers. A browser asked to keep a fade's width clear of every pick moved the strip by
 * the two pixels a choice already in sight stood inside that width.
 *
 * A mask on the strip takes its scrollbar too: drawn over the whole strip, the fade ate the thumb
 * wherever it ran under a cut end. So the fade stops over the bar's strip, as tall as the strip
 * draws its bar, read off the strip as it stands: none where the bar lies over the row and draws
 * no room of its own, as a phone's does, or where a host hides it.
 *
 * One choice can stay in sight while the rest scroll under it (`pinned`), as a board does beside
 * its cards. The host keeps it at the row's start; the strip takes its width off the row the
 * others have, so the fade, the chevron and a choice brought into sight all start after it.
 * `--size-strip-pinned` is that width, for what the host draws over it.
 *
 * A tab scrolled out by its start left the end of its name in sight, which names nothing. The slot
 * says which tab that is (`cut`) and the frame how much of it is gone (`--size-strip-cut`), so
 * the host starts its words where the tab is in sight again, or draws none in the room of a word.
 *
 * `data-choice-strip` marks the scrolling box with the mask and its `--size-strip-fade` width.
 * `data-choice-strip-frame` contains that box and the two scroll actions.
 */
import { computed, nextTick, onMounted, reactive, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { useEventListener, useResizeObserver } from '@vueuse/core'

import VButton from '@/shared/ui/VButton.vue'
import VIcon from '@/shared/ui/VIcon.vue'

const props = defineProps<{
  /** The place of the chosen choice among the row's buttons; -1 for none. */
  chosen: number
  /** The place of the choice the host keeps at the row's start; none by default. */
  pinned?: number
  /** Tabs can share a grid with separate close buttons. The tab spans its whole cell. */
  tabsOnly?: boolean
}>()

const { t } = useI18n()
const frame = ref<HTMLElement | null>(null)
const strip = ref<HTMLElement | null>(null)
const overflowing = ref(false)
const wholeTabs = reactive({ first: 0, last: Infinity })
/** The tab whose start is out of sight, how much of it is, and whether what is left holds a word. */
const cut = reactive({ index: -1, by: 0, legible: true })
/** The fade, the end of a tab with its close button and an icon with a number between them. */
const LEGIBLE_FROM = 152
const whole = (index: number) =>
  index === props.pinned ||
  (wholeTabs.first >= 0 && index >= wholeTabs.first && index <= wholeTabs.last)

/** A zoomed page scrolls by fractions and never quite reaches its end: a pixel is no cut. */
const SLACK = 1

const choicesIn = (node: HTMLElement) => [
  ...node.querySelectorAll(props.tabsOnly ? '[aria-selected]' : 'button'),
]

/** Whether a choice is cut at either end of the row, read off the strip as it stands. */
const more = reactive({ before: false, after: false })
/** How tall the strip draws its bar, in pixels: the room it takes under the row. */
const bar = ref(0)
/** The pinned choice: how wide it is, and how much of the row's start it covers now. */
const kept = reactive({ width: 0, over: 0 })
const ends = [
  { side: 'before', chevron: 'chevron-left', direction: -1 },
  { side: 'after', chevron: 'chevron-right', direction: 1 },
] as const

function measure() {
  const node = strip.value
  const outer = frame.value
  if (!node || !outer) return
  bar.value = node.offsetHeight - node.clientHeight
  const row = node.getBoundingClientRect()
  const choices = choicesIn(node)
  const pinned = choices[props.pinned ?? -1]
  const held = pinned?.getBoundingClientRect()
  kept.width = held?.width ?? 0
  kept.over = held && held.left - row.left <= SLACK ? held.width : 0
  const start = row.left + kept.over
  const first = choices.find((choice) => choice !== pinned)?.getBoundingClientRect()
  const last = choices.at(-1)?.getBoundingClientRect()
  // Compare to the original width so using room for the buttons cannot keep them around.
  overflowing.value =
    last !== undefined &&
    last.right - row.left + node.scrollLeft - outer.getBoundingClientRect().width > SLACK
  more.before = first !== undefined && start - first.left > SLACK
  more.after = last !== undefined && last.right - row.right > SLACK
  if (props.tabsOnly) {
    // At a cut edge the tab can still be selected, but a close action must not
    // survive on its own after the name has scrolled out.
    wholeTabs.first = more.before
      ? choices.findIndex(
          (tab) => tab !== pinned && tab.getBoundingClientRect().left >= start - SLACK,
        )
      : 0
    cut.index = more.before && wholeTabs.first !== 0 ? cutAt(choices, pinned, start) : -1
    wholeTabs.last = more.after
      ? choices.findIndex((tab) => tab.getBoundingClientRect().right > row.right + SLACK) - 1
      : Infinity
  }
}

/** The place of the tab the row's start runs through, noting how it is cut; -1 for none. */
function cutAt(tabs: readonly Element[], pinned: Element | undefined, start: number) {
  const index = tabs.findIndex((tab) => tab !== pinned && tab.getBoundingClientRect().right > start)
  const box = tabs[index]?.getBoundingClientRect()
  if (!box || start - box.left <= SLACK) return -1
  cut.by = start - box.left
  cut.legible = box.right - start >= LEGIBLE_FROM
  return index
}

/** `start` for the tab cut there, `out` for one with no room left for a word; none for another. */
function cutAs(index: number) {
  if (index !== cut.index) return undefined
  return cut.legible ? 'start' : 'out'
}

function scrollChoices(direction: -1 | 1) {
  const node = strip.value
  if (node) node.scrollLeft += direction * Math.floor(node.clientWidth * 0.75)
}
// The strip changes width with its host, and its row with the choices it holds: the one chosen
// widens as it takes the heavier weight, after the pick that brought it in.
useResizeObserver(
  computed(() => [frame.value, strip.value, strip.value?.firstElementChild as HTMLElement | null]),
  () => {
    measure()
    revealChosen()
  },
)

/** Where a choice's words are drawn: the choice's own box holds its padding too. */
function wordsOf(choice: HTMLElement): DOMRect {
  const range = document.createRange()
  range.selectNodeContents(choice)
  return range.getBoundingClientRect()
}

/** What the pinned choice covers of a later one; an earlier one is reached by scrolling it back. */
const roomUnder = (place: number) => (place > (props.pinned ?? Infinity) ? kept.width : 0)

/** Into the row, and only when it is not in sight already: the strip is all that scrolls for it. */
function reveal(target: Element | null | undefined) {
  const node = strip.value
  if (!node || !(target instanceof HTMLElement)) return
  measure()
  const row = node.getBoundingClientRect()
  const choices = choicesIn(node)
  const box = target.getBoundingClientRect()
  const words = props.tabsOnly ? box : wordsOf(target)
  // Fitting the full tab takes precedence over leaving room for both fades.
  // Otherwise a resize can push its close button out of the opposite edge.
  const sides = target === choices[0] || target === choices.at(-1) ? 1 : 2
  const place = choices.indexOf(target)
  if (place === props.pinned && kept.over) return
  const under = roomUnder(place)
  const room = Math.max(0, row.width - under - box.width) / sides
  const fade = Math.min(
    Number.parseFloat(getComputedStyle(node).getPropertyValue('--size-strip-fade')),
    room,
  )
  const start = row.left + Math.min(under, kept.over) + (more.before ? fade : 0)
  const end = row.right - (more.after ? fade : 0)
  if (words.left >= start - SLACK && words.right <= end + SLACK) return
  if (words.left < start) {
    node.scrollLeft =
      target === choices[0] ? 0 : node.scrollLeft + box.left - row.left - under - fade
  } else {
    node.scrollLeft =
      target === choices.at(-1) ? node.scrollWidth : node.scrollLeft + box.right - row.right + fade
  }
}

function revealChosen() {
  const node = strip.value
  if (node && props.chosen >= 0) reveal(choicesIn(node)[props.chosen])
}

onMounted(revealChosen)
// Once the whole flush is over, and not in its post queue. A card's overview is `v-show`, which
// shows it from that same queue and behind this watcher, so a section leaving had left nothing to
// measure: asking for layout there collapsed the scroller to an empty body, the browser clamped it
// to 0, and the strip left from under the pointer that pressed it.
watch([() => props.chosen, () => props.pinned], () => nextTick(revealChosen))

/**
 * Focus brought by a press is not brought in as it lands; any other is. A press focuses a choice
 * on its way down and chooses it on its way up, and a strip moved in between left another choice,
 * or none, under the pointer, so the press chose nothing; a finger's tap, whose press the browser
 * sends after the finger lifts, lost its first try the same way.
 *
 * The choice a press focused is brought in once the press is over, wherever it was let go, in the
 * task after the click it makes. Its being chosen could not say so: a press on the one already
 * chosen changes nothing, and one let go off the row chooses nothing, and either left a focused
 * choice under the fade.
 */
// A release over a disabled control can send pointerup without mouseup.
let pressing: 'down' | 'released' | false = false
useEventListener(strip, 'mousedown', () => {
  pressing = 'down'
})
useEventListener(
  window,
  ['pointerup', 'pointercancel', 'mouseup'],
  () => {
    if (pressing !== 'down') return
    pressing = 'released'
    setTimeout(pressed)
  },
  { capture: true },
)

function pressed() {
  if (pressing !== 'released') return
  pressing = false
  const choice = document.activeElement
  if (strip.value?.contains(choice)) reveal(choice)
}

function focused(event: FocusEvent) {
  if (!pressing) reveal(event.target as Element | null)
}
</script>

<template>
  <div
    ref="frame"
    class="choice-strip-frame"
    :class="{ 'is-overflowing': overflowing }"
    :style="{
      '--size-strip-bar': `${bar}px`,
      '--size-strip-pinned': `${kept.width}px`,
      '--size-strip-over': `${kept.over}px`,
      '--size-strip-cut': `${cut.by}px`,
    }"
    data-choice-strip-frame
  >
    <div
      ref="strip"
      class="choice-strip"
      :class="{ 'more-before': more.before, 'more-after': more.after, 'tabs-only': tabsOnly }"
      data-choice-strip
      @focusin="focused"
      @scroll="measure"
    >
      <slot
        :cut="cutAs"
        :whole="whole"
      />
    </div>
    <template
      v-for="end in ends"
      :key="end.side"
    >
      <VButton
        v-if="overflowing && more[end.side]"
        class="scroll-choice"
        size="inline"
        variant="ghost"
        tabindex="-1"
        :class="end.side"
        :aria-label="t(`choiceStrip.${end.side}`)"
        icon
        @mousedown.prevent
        @click="scrollChoices(end.direction)"
      >
        <VIcon
          :name="end.chevron"
          :size="18"
        />
      </VButton>
    </template>
  </div>
</template>

<style scoped>
.choice-strip-frame {
  --size-strip-bar: 0px;
  --size-strip-cut: 0px;
  --size-strip-over: 0px;
  --size-strip-pinned: 0px;
  --size-strip-button: var(--space-6);

  /* The way back stands in the host's inset, and what does not fit there takes room before the
     row. A host whose rows keep one left edge gives none (`--space-strip-before`): the button
     then lies over the row's faded start. */
  --space-strip-start: var(
    --space-strip-before,
    max(0px, var(--size-strip-button) - var(--space-dialog-inset))
  );
  --space-strip-end: max(
    0px,
    var(--size-strip-button) - var(--space-dialog-inset) + var(--size-scrollbar)
  );

  position: relative;
  min-width: 0;

  &.is-overflowing {
    padding-inline: var(--space-strip-start) var(--space-strip-end);
  }
}

.scroll-choice {
  --size-control-inline: var(--size-strip-button);

  position: absolute;
  inset-block: 0 var(--size-strip-bar);

  &.before {
    inset-inline-start: max(
      var(--space-strip-start) - var(--size-strip-button),
      -1 * var(--space-dialog-inset)
    );
  }

  &.after {
    inset-inline-end: calc(var(--space-strip-end) - var(--size-strip-button));
  }
}

.choice-strip {
  --size-strip-fade: var(--space-8);
  --strip-fade-start: black;
  --strip-fade-end: black;

  position: relative;
  overflow-x: auto;

  &.tabs-only {
    scrollbar-width: none;
  }

  &.more-before {
    --strip-fade-start: transparent;
  }

  &.more-after {
    --strip-fade-end: transparent;
  }

  /* A mask reads only how opaque its image is, so the colour stands for "shown". The fade over
     the row, under it the bar's strip laid whole (`--size-strip-bar`), and the pinned choice
     whole over the fade's start, which moves past it (`--size-strip-over`). */
  &:is(.more-before, .more-after) {
    mask-image:
      linear-gradient(
        to right,
        var(--strip-fade-start) var(--size-strip-over),
        black calc(var(--size-strip-over) + var(--size-strip-fade)),
        black calc(100% - var(--size-strip-fade)),
        var(--strip-fade-end)
      ),
      linear-gradient(black, black), linear-gradient(black, black);
    mask-repeat: no-repeat;
    mask-position: top, bottom, left;
    mask-size:
      100% calc(100% - var(--size-strip-bar)),
      100% var(--size-strip-bar),
      var(--size-strip-over) 100%;
  }
}
</style>
