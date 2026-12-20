<script setup lang="ts">
/**
 * One toggle that stands on its own: on or off, beside others that are too.
 *
 * Not a segment. A segmented control is one choice among exclusive options;
 * these are independent switches a reader presses in any combination, such as
 * the Work filter's presets. Pressed is the chosen segment's ground, the full
 * ink and a non-colour cue, so it reads as on without a colour that
 * means something else and with more than a change of tone.
 *
 * A press changes no box. A check set beside the words made the chip 18px wider,
 * and everything along the row moved to make that room, and back.
 */
import { computed } from 'vue'

const props = withDefaults(
  defineProps<{
    pressed: boolean
    /** Filter choices reserve a mark, unless the content itself changes (e.g. = and ≠). */
    indicator?: 'check' | 'minus' | 'content' | 'bar'
    /**
     * The target an icon button has, for a toggle a narrow host shows as its sign alone:
     * under a finger or on a phone-wide screen it answers a press across
     * `--size-control-target` whatever it draws (`reach.css`).
     */
    reach?: boolean
  }>(),
  { reach: false, indicator: 'bar' },
)

const emit = defineEmits<{ toggle: [] }>()
const bar = computed(() => props.indicator === 'bar')
const mark = computed(() => {
  if (props.indicator === 'content' || bar.value) return null
  if (!props.pressed) return ''
  return props.indicator === 'minus' ? '−' : '✓'
})
</script>

<template>
  <button
    class="toggle-chip"
    type="button"
    :class="{ reach, bar }"
    :aria-pressed="pressed"
    @click="emit('toggle')"
  >
    <span
      v-if="mark !== null"
      class="toggle-mark"
      aria-hidden="true"
      >{{ mark }}</span
    >
    <slot />
  </button>
</template>

<style scoped>
.toggle-mark {
  width: 1em;
}

/* A compact control, the height of the segmented control beside it. */
.toggle-chip {
  position: relative;
  display: inline-flex;
  flex: 0 0 auto;
  gap: var(--space-1);
  align-items: center;
  min-height: var(--size-control-height-compact);
  padding: 0 var(--space-3);
  border: 0;
  color: var(--color-text-muted);
  font: var(--font-control);
  white-space: nowrap;
  background: var(--color-control-surface);
  border-radius: var(--radius-control);
  cursor: pointer;

  /* A forced palette clears the fill that made a chip at rest a control, and its word read
     as a line of text. It takes an edge, as `VButton` does; the ring below replaces it. */
  @media (forced-colors: active) {
    outline: 1px solid ButtonText;
    outline-offset: -1px;
  }

  &:hover,
  &[aria-pressed='true'] {
    color: var(--color-text);
  }

  &[aria-pressed='true'] {
    background: var(--color-surface-active);

    /*
     * A forced palette clears that ground and repaints the word, and it would clear the bar
     * too. Kept out of its reach the bar held the ink the chip was given, as light as the
     * palette's page in a light one. So the chip takes the palette's own pair and all of it
     * stays out of reach, or a plate in the page's colour goes behind the word as well, the
     * colour of the word. What is out of reach chooses its own ring.
     */
    @media (forced-colors: active) {
      color: HighlightText;
      background: Highlight;
      forced-color-adjust: none;

      &:focus-visible {
        outline-color: Highlight;
      }
    }

    &.bar::after {
      content: '';
      position: absolute;
      inset-block-end: var(--space-1);
      inset-inline: var(--space-3);
      block-size: var(--space-half);
      background: currentcolor;
    }
  }

  &:focus-visible {
    outline: var(--size-focus-ring) solid var(--color-focus-ring);
    outline-offset: 2px;
  }
}
</style>

<style scoped src="./reach.css"></style>
