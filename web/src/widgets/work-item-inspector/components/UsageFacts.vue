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
    facts: readonly { key: string; text: string; label?: string; why?: string }[]
    columns?: boolean
    summary?: boolean
  }>(),
  { columns: false, summary: false },
)
</script>

<template>
  <span
    class="usage-facts"
    :class="{ 'in-columns': columns, 'usage-summary': summary }"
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
  min-width: 0;
  font-variant-numeric: tabular-nums;
  overflow: clip;
}

.usage-fact {
  position: relative;

  /* A fact moves to a line of its own if it needs the room. One wider than the whole
     line wraps inside that line so the clipped separator never hides part of the figure. */
  max-inline-size: 100%;
  padding-inline-start: var(--space-4);
  margin-inline: calc(-1 * var(--space-4)) var(--space-4);
  overflow-wrap: anywhere;

  &::before {
    content: '·' / '';
    position: absolute;
    inset-inline-start: 0;
    width: var(--space-4);
    text-align: center;
  }
}

.usage-fact-label {
  color: var(--color-text-tertiary);
}

/* A card summary can span several lines. Each reading travels with its own label. */
.usage-facts.usage-summary {
  gap: var(--space-2) var(--space-5);
  align-items: baseline;
  overflow: visible;

  .usage-fact {
    display: inline-flex;
    flex-wrap: wrap;
    align-items: baseline;
    padding: 0;
    margin: 0;
    color: var(--color-text);

    &::before {
      content: none;
    }
  }

  .usage-fact-label {
    color: var(--color-text-muted);
  }
}

@container drawer (width >= 560px) {
  .usage-facts.in-columns {
    display: contents;

    .usage-fact {
      max-inline-size: none;
      padding: 0;
      margin: 0;
      text-align: end;
      white-space: nowrap;

      &::before {
        content: none;
      }
    }
  }
}
</style>
