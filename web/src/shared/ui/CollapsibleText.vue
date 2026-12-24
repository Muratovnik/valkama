<script setup lang="ts">
/**
 * Text that may run long, shown to a few lines until the reader asks for the rest.
 *
 * Agents write descriptions and comments a screen long, and the inspector used
 * to print every one of them in full: one item read as a ribbon nearly ten
 * thousand pixels tall, with the comment field at its far end. The whole text
 * stays in the document, so search and a screen reader still reach it; only
 * its height is held until the toggle is pressed. The toggle appears only when
 * something is actually hidden.
 *
 * What is held is either `text`, drawn by `RichText`, or whatever the default slot
 * holds, such as a work report's three sections; `resetKey` then says when the content
 * is new and the hold starts again.
 *
 * The height is counted in lines of the host's type, and then ends at the last
 * line it holds whole: the gaps between blocks shift the lines of a text, and a
 * held list used to end through the middle of one, half of it showing above the
 * toggle.
 *
 * `place` names the text (`itemTextKey`), so that a passage of it can be selected and linked to:
 * a followed link then finds its passage here, opens the text round it, brings it into view and
 * marks it, or says that the text has changed since (`textPlace.ts`).
 *
 * The host sets the type on this component's root, the way it would on the
 * paragraph this replaces.
 */
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { useResizeObserver } from '@vueuse/core'

import { moveFocus } from '@/shared/lib/moveFocus.ts'
import { placeFor, takePlace } from '@/shared/lib/sentPlace.ts'
import { findPlace } from '@/shared/lib/textPlace.ts'
import { markPlace, showPlace, unmarkPlace } from '@/shared/ui/placeMark.ts'
import RichText from '@/shared/ui/RichText.vue'
import VButton from '@/shared/ui/VButton.vue'

const props = withDefaults(
  defineProps<{
    /** Whether the first sentence of a long `text` is drawn as its heading. */
    lead?: boolean
    lines?: number
    /** Which text of a work item it is, for links to a passage of it. */
    place?: string
    resetKey?: string | number
    text?: string
  }>(),
  { text: '', lead: false, lines: 8, place: undefined, resetKey: undefined },
)

const { t } = useI18n()
const expanded = ref(false)
const overflowing = ref(false)
const body = ref<HTMLElement | null>(null)
/** Where the held text ends, in pixels from its top; null holds by the line count alone. */
const cut = ref<number | null>(null)
/** The line count on the root, where the default cut is worked out from it. */
const linesStyle = computed(() => ({ '--collapsible-lines': props.lines }))
const cutStyle = computed(() =>
  cut.value === null ? {} : { '--collapsible-cut': `${cut.value}px` },
)

/** The bottom of the last line box that ends within `limit`, or null where none can be read. */
function lastWholeLine(element: HTMLElement, limit: number): number | null {
  if (typeof document.createRange !== 'function') return null
  const range = document.createRange()
  range.selectNodeContents(element)
  const top = element.getBoundingClientRect().top
  let bottom = 0
  for (const rect of range.getClientRects()) {
    const end = rect.bottom - top
    if (end <= limit + 0.5 && end > bottom) bottom = end
  }
  return bottom > 0 ? Math.ceil(bottom) : null
}

function measure() {
  const element = body.value
  if (!element || expanded.value) return
  const limit = props.lines * Number.parseFloat(getComputedStyle(element).lineHeight)
  if (!Number.isFinite(limit)) {
    overflowing.value = element.scrollHeight > element.clientHeight + 1
    return
  }
  overflowing.value = element.scrollHeight > limit + 1
  cut.value = overflowing.value ? lastWholeLine(element, limit) : null
}

useResizeObserver(body, measure)
onMounted(measure)
watch(
  () => props.resetKey ?? props.text,
  () => {
    expanded.value = false
    void nextTick(measure)
  },
)
watch(expanded, (open) => {
  if (!open) void nextTick(measure)
})
/**
 * A link inside the held text that takes focus opens the whole text. The text
 * now holds links, and Tab reached the ones below the cut: the browser scrolled
 * the held box to show the focused one, and the box then showed the middle of
 * the text with its top cut away, which nothing on the page could undo. A link
 * the reader can already see leaves the text as it is. Opened, the text has moved
 * the link away from where the browser scrolled to, so it is brought back to view.
 */
function reveal(event: FocusEvent) {
  const element = body.value
  if (!element || !overflowing.value || expanded.value) return
  if (!(event.target instanceof Element)) return
  // Where the link ends in the text, whatever the box has been scrolled to.
  const end =
    event.target.getBoundingClientRect().bottom -
    element.getBoundingClientRect().top +
    element.scrollTop
  const below = end > element.clientHeight + 1
  if (below) expanded.value = true
  element.scrollTop = 0
  if (below) void nextTick(() => event.target instanceof Element && scrollIntoSight(event.target))
}
function scrollIntoSight(link: Element) {
  link.scrollIntoView({ block: 'nearest' })
}
/** What became of the passage a link was made to, said while it is not as it was. */
const placeNote = ref('')
/** Whether a followed link has brought focus to the text. Only then does it hold focus: a text a
 *  press could focus held the next Tab, and a press on it opened the whole of it. */
const arrived = ref(false)
let marked: Range | null = null
async function goToPlace() {
  const sent = props.place ? placeFor(props.place) : null
  if (!sent) return
  takePlace(sent)
  expanded.value = true
  arrived.value = true
  await nextTick()
  const element = body.value
  if (!element) return
  const found = sent.place ? findPlace(element, sent.place) : null
  placeNote.value = found && found.status !== 'found' ? t(`textPlace.${found.status}`) : ''
  moveFocus(element, { preventScroll: true })
  if (!found?.range) {
    element.scrollIntoView({ block: 'nearest' })
    return
  }
  marked = found.range
  markPlace(marked)
  showPlace(marked)
}
onMounted(goToPlace)
watch(() => props.place && placeFor(props.place), goToPlace, { flush: 'post' })
watch(
  () => props.text,
  () => {
    placeNote.value = ''
    unmarkPlace(marked)
  },
)
onBeforeUnmount(() => unmarkPlace(marked))
/** A window that loses focus gives it back to the text, which has to be able to take it. */
function leave() {
  arrived.value = !document.hasFocus()
}
const placeStop = computed(() => (arrived.value ? -1 : undefined))

const toggleLabel = computed(() =>
  t(expanded.value ? 'platform.actions.collapse' : 'platform.actions.expand'),
)
</script>

<template>
  <div
    class="collapsible"
    :style="linesStyle"
  >
    <p
      v-if="placeNote"
      class="collapsible-note"
      role="status"
    >
      {{ placeNote }}
    </p>
    <div
      ref="body"
      class="collapsible-text"
      :class="{ clamped: !expanded }"
      :style="cutStyle"
      :tabindex="placeStop"
      :data-text-place="place"
      @blur="leave"
      @focusin="reveal"
    >
      <slot>
        <RichText
          :lead="lead"
          :source="props.text"
        />
      </slot>
    </div>
    <VButton
      v-if="overflowing"
      class="collapsible-toggle"
      size="inline"
      variant="text"
      :aria-expanded="expanded"
      flush
      @click="expanded = !expanded"
      >{{ toggleLabel }}</VButton
    >
  </div>
</template>

<style scoped>
.collapsible {
  /* The line count arrives inline here and the measured cut on the text; these
     are the fallbacks, the cut being the line count until a line is measured. */
  --collapsible-lines: 8;
  --collapsible-cut: calc(var(--collapsible-lines) * 1lh);

  display: grid;
  gap: var(--space-1);
  min-width: 0;
}

.collapsible-note {
  margin: 0;
  color: var(--color-text-muted);
  font: var(--font-detail);
}

.collapsible-text {
  min-width: 0;
  overflow-wrap: anywhere;

  /* Cut at its foot alone: a table may run on past the text's end (`--rich-table-reach`). */
  &.clamped {
    max-height: var(--collapsible-cut);
    overflow: visible clip;
  }
}

/* Opening the rest of a text is reading, not acting on it, so the toggle takes the weight
   the app gives what shows more of something — a chain's lists, a lane, a chain's details —
   and not the ghost's fill its actions wear. Under a thread's root it stood as a third chip
   of one height and one fill beside Reply and Resolve and Show more replies, and nothing said
   which of them changed the thread. Bare at rest, its words start where the text starts, so
   it reads as the text's own end. */
.collapsible-toggle {
  justify-self: start;
}
</style>
