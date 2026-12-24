<script setup lang="ts">
/**
 * A few figures of work in one line, with the same separators as the agent's other facts.
 *
 * With `columns`, and where the drawer has room, the figures stand in the columns of the grid
 * around them instead, so that a list of them can be compared down the page.
 *
 * A figure with a `why` says what it counts when pointed at, focused or pressed (`WhyWords`), so
 * the keyboard and a finger reach it as the pointer does.
 *
 * Under a column's heading a figure stands `bare`, without the unit the heading already names;
 * on a line of its own it keeps the unit.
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
      /** The figure alone, where the column's heading names its unit. */
      bare?: string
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
    :class="{ 'inline-facts': !paired, 'in-columns': columns, 'has-headings': headings, paired }"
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
        ><template v-if="headings && fact.bare"
          ><span class="usage-fact-bare">{{ fact.bare }}</span
          ><span class="usage-fact-whole">{{ fact.text }}</span></template
        ><template v-else>{{ fact.text }}</template></WhyWords
      ></span
    >
  </span>
</template>

<style scoped src="@/widgets/work-item-inspector/components/inlineFacts.css"></style>

<style scoped>
.usage-facts {
  min-width: 0;
  font-variant-numeric: tabular-nums;
}

.usage-fact {
  /* A fact moves to a line of its own if it needs the room. One wider than the whole
     line wraps inside that line so the clipped separator never hides part of the figure. */
  max-inline-size: 100%;
  overflow-wrap: anywhere;
}

.usage-fact-label {
  color: var(--color-text-tertiary);
}

.usage-fact-bare {
  display: none;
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
      .time-label,
      .usage-fact-whole {
        display: none;
      }

      .usage-fact-bare {
        display: inline;
      }
    }

    .usage-fact {
      min-width: 0;
      max-inline-size: none;
      text-align: end;
      text-wrap: pretty;

      &::before {
        content: none;
      }
    }
  }
}
</style>
