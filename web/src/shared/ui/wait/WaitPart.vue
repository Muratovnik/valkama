<script setup lang="ts">
/** One part of a wait's form (`waitForms.ts`), with the parts it holds. */
import type { WaitPartSpec } from '@/shared/ui/wait/waitForms.ts'

defineProps<{ part: WaitPartSpec }>()
</script>

<template>
  <span
    class="wait-part"
    :data-look="part.look"
    :style="{ '--wait-size': part.size }"
  >
    <WaitPart
      v-for="(held, index) in part.parts"
      :key="index"
      :part="held"
    />
  </span>
</template>

<style scoped>
.wait-part {
  /* A part without a size of its own, as one that holds others, takes the width it has. */
  --wait-size: 100%;

  display: grid;
  gap: var(--space-2);
  min-width: 0;

  &[data-look='title'],
  &[data-look='line'],
  &[data-look='quiet'] {
    inline-size: var(--wait-size);
    max-inline-size: 100%;
    block-size: var(--space-3);
    background: var(--color-rule-strong);
    border-radius: var(--radius-status);
  }

  &[data-look='title'] {
    block-size: var(--space-5);
  }

  &[data-look='quiet'] {
    block-size: var(--space-2);
    background: var(--color-rule);
  }

  &[data-look='chip'] {
    flex: 0 1 var(--wait-size);
    block-size: var(--size-control-inline);
    background: var(--color-rule);
    border-radius: var(--radius-control);
  }

  &[data-look='block'] {
    block-size: var(--wait-size);
    background: var(--color-surface);
    border-radius: var(--radius-card);
  }

  &[data-look='row'] {
    display: flex;
    gap: var(--space-4);
    align-items: start;

    /* A name beside its control stands at the control's middle, as in the fields to come. */
    &:has(> [data-look='chip']) {
      align-items: center;
    }
  }

  &[data-look='stack'] {
    flex: 1 1 0;
  }

  &[data-look='side'] {
    flex: 0 1 var(--wait-size);
    gap: var(--space-5);
    align-content: start;
    padding: var(--space-3);
    background: var(--color-surface);
    border-radius: var(--radius-card);
  }

  &[data-look='grid'] {
    grid-template-columns: repeat(auto-fill, minmax(min(100%, var(--wait-size)), 1fr));
  }

  /* As the home page lays the cards of its spaces. */
  &[data-look='cards'] {
    grid-template-columns: repeat(auto-fill, minmax(min(100%, 260px), 1fr));
    gap: var(--space-5);
  }
}

/* A narrow screen keeps what a row says and drops what stands beside it, as the lists do. */
@container wait (width <= 560px) {
  .wait-part[data-look='side'] {
    flex-basis: 100%;
  }

  .wait-part[data-look='row']
    > :is(
      :is([data-look='stack'], [data-look='side']) ~ :not([data-look='tile']),
      :is([data-look='line'], [data-look='quiet']):has(~ [data-look='stack'])
    ) {
    display: none;
  }
}

/* As wide as the board's columns, and like them past the edge where they do not fit. */
.wait-part[data-look='columns'] {
  grid-auto-columns: minmax(min(100%, 268px), 1fr);
  grid-auto-flow: column;
  overflow: clip;

  /* A column's tiles stand as far from its edge and from each other as on the board. */
  > .wait-part {
    gap: var(--space-3);
    padding: var(--space-3);
  }
}

.wait-part[data-look='sheet'] {
  flex: 1 1 0;
  gap: var(--space-4);
  align-content: start;
  padding: var(--space-4);
  background: var(--color-surface);
  border-radius: var(--radius-card);
}

.wait-part[data-look='tile'] {
  gap: var(--space-3);
  padding: var(--space-3);
  background: var(--color-surface-muted);
  border-radius: var(--radius-card);
}

/* A forced palette clears every fill to its ground: a bar is painted in the text's colour, and
   what holds bars keeps an edge. */
@media (forced-colors: active) {
  .wait-part:not(:has(> .wait-part)) {
    background: CanvasText;
    forced-color-adjust: none;
  }

  .wait-part[data-look='sheet'],
  .wait-part[data-look='tile'] {
    outline: 1px solid CanvasText;
  }
}
</style>
