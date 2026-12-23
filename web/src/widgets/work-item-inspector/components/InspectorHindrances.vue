<script setup lang="ts">
/**
 * Open blockers and inherited waits sit below the state. The state row itself
 * explains deferrals, including on tabs that do not show Overview.
 */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import { blockReason, openBlockers } from '@/widgets/work-item-inspector/utils/openBlockers.ts'

import type { WorkItem } from '@/shared/api/planningModel.ts'
import { semanticStatePresentation } from '@/shared/lib/uiSystem.ts'
import RichText from '@/shared/ui/RichText.vue'
import VIcon from '@/shared/ui/VIcon.vue'

const props = defineProps<{ item: WorkItem }>()

const { t } = useI18n()

const blockers = computed(() => openBlockers(props.item))
/**
 * What holds it from above: a wait on other work, and a goal to start on the person's word, which
 * keeps back only work nobody holds.
 */
const inherited = computed(() => {
  const { open, withheld } = props.item
  if (!open) return []
  return [
    ...(withheld.includes('ancestor_waits') ? [t('workItem.head.ancestorBlocker')] : []),
    ...(withheld.includes('ancestor_start_on_word') && !withheld.includes('held')
      ? [t('workItem.head.ancestorOnWord')]
      : []),
  ]
})
const manual = computed(() => props.item.open && props.item.state?.category === 'blocked')
const reason = computed(() => blockReason(props.item) || t('workItem.head.noBlockReason'))
/** A blocker as the facet registry words a wait: «Ждёт MAIN-12», then what it is. */
const blockerTone = semanticStatePresentation({
  dimension: 'work-item-readiness',
  state: 'blocked',
}).tone
</script>

<template>
  <ul
    v-if="manual || blockers.length || inherited.length"
    class="blockers"
  >
    <li
      v-if="manual"
      class="blocker"
      data-hindrance="manual"
    >
      <VIcon
        class="blocker-glyph"
        name="waiting"
        :data-tone="blockerTone"
        :size="14"
        :stroke-width="2"
      />
      <div class="blocker-text">
        <span class="blocker-label">{{ `${t('workItem.head.blockReason')} ` }}</span>
        <RichText
          :source="reason"
          inline
        />
      </div>
    </li>
    <li
      v-for="link in blockers"
      :key="link.reference"
      class="blocker"
      data-hindrance="link"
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
    <li
      v-for="line in inherited"
      :key="line"
      class="blocker"
      data-hindrance="ancestor"
    >
      <VIcon
        class="blocker-glyph"
        name="waiting"
        :data-tone="blockerTone"
        :size="14"
        :stroke-width="2"
      />
      <span class="blocker-text">{{ line }}</span>
    </li>
  </ul>
</template>

<style scoped>
.blockers {
  display: grid;
  flex-basis: 100%;
  grid-column: 2 / -1;
  gap: var(--space-2);
  min-width: 0;

  /* Keep the reason closer to its state than to the person responsible: 8px over it and 12 under
     it, whatever the gap between the lines of facts it stands among. */
  padding: 0;
  margin-block: calc(var(--space-2) - var(--space-facts-row))
    calc(var(--space-3) - var(--space-facts-row));
  margin-inline: 0;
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
  font: var(--font-detail);
}

.blocker-text {
  min-width: 0;
  overflow-wrap: anywhere;
}

/* The space after it is a character, so the line keeps it when it is copied or read out. */
.blocker-label {
  color: var(--color-text-muted);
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
