<script setup lang="ts">
/**
 * Open blockers on Overview. A deferred state carries its own explanation beside its
 * state control, even on tabs that do not show Overview.
 */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import { openBlockers } from '@/widgets/work-item-inspector/utils/openBlockers.ts'

import type { WorkItem } from '@/shared/api/planningModel.ts'
import { semanticStatePresentation } from '@/shared/lib/uiSystem.ts'
import RichText from '@/shared/ui/RichText.vue'
import VIcon from '@/shared/ui/VIcon.vue'

const props = defineProps<{ item: WorkItem }>()

const { t } = useI18n()

const blockers = computed(() => openBlockers(props.item))
/** A blocker as the facet registry words a wait: «Ждёт MAIN-12», then what it is. */
const blockerTone = semanticStatePresentation({
  dimension: 'work-item-readiness',
  state: 'blocked',
}).tone
</script>

<template>
  <ul
    v-if="blockers.length"
    class="blockers"
  >
    <li
      v-for="link in blockers"
      :key="link.reference"
      class="blocker"
    >
      <VIcon
        class="blocker-glyph"
        name="waiting"
        :data-tone="blockerTone"
        :size="14"
        :stroke-width="2"
      />
      <RichText
        class="blocker-text"
        :source="`${t('workItem.facet.waiting', { reference: link.reference })} — ${link.title}`"
        inline
      />
    </li>
  </ul>
</template>

<style scoped>
.blockers {
  display: grid;
  gap: var(--space-1);
  padding: 0;
  margin: 0;
  list-style: none;
}

/* A wait reads as the facet does everywhere else: its glyph in the hue of a
   stop, then «Ждёт» and the reference, which opens the blocker. The glyph sits
   on the first line's baseline, as a letter would, and a long title wraps
   under the words rather than under the glyph. */
.blocker {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  gap: var(--space-2);
  align-items: baseline;
  color: var(--color-text);
  font: var(--font-line);
}

/* A glyph's baseline is its bottom edge; the margin sets it a little below the
   line's baseline, where a letter's descender would end. */
.blocker-glyph {
  margin-bottom: calc(-2 * var(--space-hair));
  color: var(--color-text-tertiary);

  &[data-tone='danger'] {
    color: var(--color-danger);
  }
}
</style>
