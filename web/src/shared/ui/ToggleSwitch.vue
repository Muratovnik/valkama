<script setup lang="ts">
import { computed } from 'vue'

const props = withDefaults(
  defineProps<{
    label: string
    modelValue: boolean
    offLabel: string
    onLabel: string
    busy?: boolean
    disabled?: boolean
    showStateLabel?: boolean
  }>(),
  { disabled: false, busy: false, showStateLabel: true },
)

const emit = defineEmits<{ 'update:modelValue': [value: boolean] }>()

/** Absent rather than false, because `aria-busy="false"` is a claim and not a default. */
const busyMark = computed(() => props.busy || undefined)

/** The switch says which way it is thrown, in the caller's own words. */
const stateLabel = computed(() => (props.modelValue ? props.onLabel : props.offLabel))

function toggle(current: boolean) {
  emit('update:modelValue', !current)
}
</script>

<template>
  <button
    class="toggle-switch"
    type="button"
    role="switch"
    :aria-label="label"
    :aria-checked="modelValue"
    :aria-busy="busyMark"
    :disabled="disabled || busy"
    @click="toggle(modelValue)"
  >
    <span
      class="toggle-track"
      aria-hidden="true"
      ><span class="toggle-knob"
    /></span>
    <span
      v-if="showStateLabel"
      class="toggle-state"
      >{{ stateLabel }}</span
    >
  </button>
</template>

<style scoped>
.toggle-switch {
  display: inline-flex;
  gap: var(--space-2);
  align-items: center;

  /* A 22px track with nothing to widen it, so the height here is the pointer
     target rather than the drawing. */
  min-height: var(--size-control-target);
  padding: var(--space-1);

  /* The track is the mark and the button its larger target, drawn by nothing at rest: the
     track stands on the edge of the column it is in and the target reaches outward, past its
     ends, as far as it is inset. Inset inside the column, a switch's track stood 4px in from the
     words over it and from its neighbours' edges, in Settings at every width. */
  margin-inline: calc(-1 * var(--space-1));
  border: 0;
  color: var(--color-text);
  background: transparent;
  border-radius: var(--radius-control);
  cursor: pointer;

  &:disabled {
    opacity: 0.6;
    cursor: wait;
  }
}

.toggle-track {
  position: relative;
  display: grid;
  align-items: center;
  width: 38px;
  height: 22px;
  background: var(--color-surface-active);

  /* A pill, not an 11px corner: the track is round because it is 22px tall,
     and spelling half its height here is a second place to change when it
     is not. */
  border-radius: 999px;
  transition: background var(--duration-quick) var(--ease-out);

  /* The switch stands on the line of its words. An empty track gave its lower edge as the
     baseline, and a name beside the switch, set on that, sank 6px under the words. */
  &::before {
    content: '\200b';
    font: var(--font-name);
  }
}

.toggle-knob {
  position: absolute;
  top: 3px;
  left: 3px;
  width: 16px;
  height: 16px;
  background: var(--color-surface);
  border-radius: 50%;
  transition: transform var(--duration-quick) var(--ease-out);
}

.toggle-switch[aria-checked='true'] .toggle-track {
  /* On is where a control stands, not a meaning, so the track takes the
     primary-action ink rather than a hue. It was the green of finished work,
     which said "done" about a switch that only says "on". */
  background: var(--color-action-primary);
}

.toggle-switch[aria-checked='true'] .toggle-knob {
  transform: translateX(16px);
}

/* The word keeps one width as it changes. It says what a control says, at a
   control's weight rather than a heading's. */
.toggle-state {
  min-width: 92px;
  font: var(--font-name);
  text-align: left;
}

/* A forced palette clears both fills, which leaves nothing to say which way the switch
   is thrown, so the two stay out of its reach and take its own colours. */
@media (forced-colors: active) {
  .toggle-track,
  .toggle-knob {
    forced-color-adjust: none;
  }

  .toggle-track {
    background: Canvas;
    outline: 1px solid ButtonText;
    outline-offset: -1px;
  }

  .toggle-knob {
    background: ButtonText;
  }

  .toggle-switch[aria-checked='true'] .toggle-track {
    background: Highlight;
    outline-color: Highlight;
  }

  .toggle-switch[aria-checked='true'] .toggle-knob {
    background: HighlightText;
  }
}

@media (prefers-reduced-motion: reduce) {
  .toggle-track,
  .toggle-knob {
    transition: none;
  }
}
</style>
