<script setup lang="ts">
/**
 * A few figures of work in one line, a dot between them. A wrapped line starts without a dot:
 * the dot stands in the room each fact's margin takes from the line, which the line clips.
 *
 * With `columns`, and where the drawer has room, the figures stand in the columns of the grid
 * around them instead, so that a list of them can be compared down the page.
 *
 * A figure with a `why` says what it counts when pointed at, focused or pressed (`WhyWords`), so
 * the keyboard and a finger reach it as the pointer does.
 *
 * Each figure is marked by its key, `data-fact`, which is what a reader of it selects it by.
 */
import WhyWords from '@/shared/ui/WhyWords.vue'

withDefaults(
  defineProps<{
    /** `label` stands with its figure, in the quieter ink. Both wrap together when they fit. */
    facts: readonly {
      key: string
      text: string
      label?: string
      /** On a wrapped line a missing reading has no unit to identify it by. */
      missingLabel?: string
      why?: string
    }[]
    columns?: boolean
    /** A shared header identifies the columns in the wide layout. */
    headings?: boolean
    /** The name and its three figures occupy two pairs of cells on a narrow drawer. */
    paired?: boolean
    /** A run can also show elapsed time, including pauses, on its next line. */
    timeLabel?: string
  }>(),
  { columns: false },
)
</script>

<template>
  <span
    class="usage-facts"
    :class="{ 'in-columns': columns, 'has-headings': headings, paired }"
    data-hint-walk
  >
    <span
      v-for="fact in facts"
      :key="fact.key"
      class="usage-fact"
      :data-fact="fact.key"
      ><span
        v-if="fact.label"
        class="usage-fact-label"
        >{{ fact.label }}&nbsp;</span
      ><span
        v-else-if="timeLabel && fact.key === 'time'"
        class="usage-fact-label time-label"
        >{{ timeLabel }}&nbsp;</span
      ><span
        v-else-if="fact.missingLabel"
        class="usage-fact-label missing-label"
        >{{ fact.missingLabel }}&nbsp;</span
      ><WhyWords
        :text="fact.text"
        :why="fact.why"
    /></span>
  </span>
</template>

<style scoped>
.usage-facts {
  display: flex;
  flex-wrap: wrap;
  row-gap: var(--space-1);
  min-width: 0;
  font-variant-numeric: tabular-nums;
  overflow: clip;
}

.usage-fact {
  /* A fact moves to a line of its own if it needs the room. One wider than the whole
     line wraps inside that line so the clipped separator never hides part of the figure. */
  max-inline-size: 100%;
  overflow-wrap: anywhere;

  .usage-facts:not(.paired) & {
    position: relative;
    padding-inline-start: var(--space-4);
    margin-inline: calc(-1 * var(--space-4)) var(--space-4);

    &::before {
      content: '·' / '';
      position: absolute;
      inset-inline-start: 0;
      width: var(--space-4);
      text-align: center;
    }
  }
}

.usage-fact-label {
  color: var(--color-text-tertiary);
}

@container drawer (width < 560px) {
  .usage-facts.paired {
    display: contents;

    .usage-fact:not(:first-child) {
      text-align: end;
    }
  }
}

@container drawer (width >= 560px) {
  .usage-facts.in-columns {
    display: contents;

    &.has-headings {
      .missing-label,
      .time-label {
        display: none;
      }
    }

    .usage-fact {
      min-width: 0;
      max-inline-size: none;
      padding: 0;
      margin: 0;
      text-align: end;
      text-wrap: pretty;

      &::before {
        content: none;
      }
    }
  }
}
</style>
