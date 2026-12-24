<script setup lang="ts">
/**
 * One toggle that stands on its own: on or off, beside others that are too.
 *
 * Not a segment. A segmented control is one choice among exclusive options;
 * these are independent switches a reader presses in any combination, such as
 * the Work filter's values. Pressed is the chosen segment's ground, the full
 * ink and an outline, so it reads as on without a colour that means something
 * else and with more than a change of tone. A value that is shut out keeps the
 * outline and has a line through its words.
 *
 * A press changes no box: the outline is drawn inside the chip. A check set
 * beside the words made the chip 18px wider, and everything along the row
 * moved to make that room, and back.
 */
withDefaults(
  defineProps<{
    pressed: boolean
    /** Pressed the other way: what is chosen is shut out. */
    excluded?: boolean
    /** Its words say that it is on, as = and ≠ do, and it draws no outline. */
    plain?: boolean
    /**
     * The target an icon button has, for a toggle a narrow host shows as its sign alone:
     * under a finger or on a phone-wide screen it answers a press across
     * `--size-control-target` whatever it draws (`reach.css`).
     */
    reach?: boolean
  }>(),
  { excluded: false, plain: false, reach: false },
)

const emit = defineEmits<{ toggle: [] }>()
</script>

<template>
  <button
    class="toggle-chip"
    type="button"
    :class="{ excluded, plain, reach }"
    :aria-pressed="pressed"
    @click="emit('toggle')"
  >
    <slot />
  </button>
</template>

<style scoped>
/* A compact control, the height of the segmented control beside it. */
.toggle-chip {
  --color-chip-word: var(--color-text-muted);

  position: relative;
  display: inline-flex;
  flex: 0 0 auto;
  gap: var(--space-1);
  align-items: center;
  min-height: var(--size-control-height);
  padding: 0 var(--space-3);
  border: 0;
  color: var(--color-chip-word);
  font: var(--font-name);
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
    --color-chip-word: var(--color-text);
  }

  &[aria-pressed='true'] {
    background: var(--color-surface-active);

    /* Said again as an outline, inside the box, so that a press moves nothing; the keyboard's
       ring takes its place while the chip has focus. */
    &:not(.plain, :focus-visible) {
      outline: 1px solid var(--color-accent);
      outline-offset: -1px;
    }

    /*
     * A forced palette clears that ground and repaints the word. So the chip takes the
     * palette's own pair and all of it stays out of reach, or a plate in the page's colour goes
     * behind the word as well, the colour of the word. What is out of reach chooses its own ring.
     */
    @media (forced-colors: active) {
      color: HighlightText;
      background: Highlight;
      forced-color-adjust: none;

      &:focus-visible {
        outline-color: Highlight;
      }
    }
  }

  &.excluded {
    text-decoration: line-through;
  }

  &:focus-visible {
    outline: var(--size-focus-ring) solid var(--color-focus-ring);
    outline-offset: var(--space-half);
  }
}
</style>

<style scoped src="./reach.css"></style>
