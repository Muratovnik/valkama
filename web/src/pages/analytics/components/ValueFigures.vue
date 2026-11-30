<script setup lang="ts">
/**
 * A list of a value's figures in its side panel, a name and its figure to a line, the figures in
 * one column of tabular numbers: the period's, and a task's or a session's of all time. Each
 * figure is marked by its key (`data-figure`), which is what a reader of it selects it by.
 *
 * The panel's lists stand one under the next, and their figures start at one edge: each list's
 * column of names is as wide as the widest name of every list the panel shows (`room`), held
 * unseen and with no height under its first name, so it is neither read nor heard. Sized each by
 * its own names, «Share of the whole» set the period's figures 41.6px right of those of all time
 * under them.
 */
import { computed } from 'vue'

const props = withDefaults(
  defineProps<{
    figures: readonly { key: string; name: string; text: string }[]
    /** The names of every list of figures the panel shows, whose widest sets the names' column. */
    room?: readonly string[]
  }>(),
  { room: () => [] },
)

const held = computed(() => props.room.join('\n'))
/** The names held under a list's name: under its first, and only where there are any. */
const roomOf = (index: number) => (index === 0 && held.value ? held.value : undefined)
</script>

<template>
  <dl class="value-figures">
    <div
      v-for="(figure, index) in figures"
      :key="figure.key"
      class="value-figure"
      :data-figure="figure.key"
    >
      <dt
        class="value-figure-name"
        :data-room="roomOf(index)"
      >
        {{ figure.name }}
      </dt>
      <dd class="value-figure-text">{{ figure.text }}</dd>
    </div>
  </dl>
</template>

<style scoped>
.value-figures {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  gap: var(--space-1) var(--space-4);
  margin: 0;
  font: var(--font-detail);
}

.value-figure {
  display: contents;

  & .value-figure-name {
    color: var(--color-text-muted);
  }

  & .value-figure-text {
    margin: 0;
    color: var(--color-text);
    font-variant-numeric: tabular-nums;
  }
}

/* The other lists' names, one to a line, as wide as the widest and with no height: the column
   of names is that wide in every list, so the figures of each start at one edge. Its lines are
   cut below, never across, so they add no scrolling under the panel's last list either. */
.value-figure-name[data-room]::after {
  content: attr(data-room) / '';
  display: block;
  block-size: 0;
  white-space: pre;
  overflow-y: clip;
  visibility: hidden;
}
</style>
