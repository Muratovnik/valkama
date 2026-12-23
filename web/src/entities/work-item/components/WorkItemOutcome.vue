<script setup lang="ts">
/**
 * What the task came to: two lines of what was done, and the whole report behind the heading. On
 * the card it stands in, and over the answers of its review, wherever that is read.
 *
 * `linked` offers the way to the same report in the card's discussion, where one is beside it.
 */
import { ref } from 'vue'
import { useI18n } from 'vue-i18n'

import WorkReport from '@/entities/work-item/components/WorkReport.vue'

import type { WorkItem } from '@/shared/api/planningModel.ts'
import { moveFocus } from '@/shared/lib/moveFocus.ts'
import { plainText } from '@/shared/lib/richText.ts'
import RichText from '@/shared/ui/RichText.vue'
import { vTooltip } from '@/shared/ui/tooltipAnchors.ts'
import VButton from '@/shared/ui/VButton.vue'
import VDisclosure from '@/shared/ui/VDisclosure.vue'

const props = withDefaults(
  defineProps<{
    item: Pick<WorkItem, 'summary' | 'summary_comment_id'>
    heading?: 'h3' | 'h4'
    linked?: boolean
  }>(),
  { heading: 'h3' },
)
const { t } = useI18n()
/** Open, the report stands in full and its preview gives way to it. */
const opened = ref(false)

function viewReport() {
  const report = document.querySelector<HTMLElement>(
    `#work-report-${props.item.summary_comment_id}`,
  )
  report?.scrollIntoView({ block: 'start' })
  moveFocus(report, { preventScroll: true })
}
</script>

<template>
  <section
    v-if="item.summary"
    class="outcome"
  >
    <VDisclosure
      v-model:open="opened"
      class="outcome-details"
      :heading="heading"
    >
      <template #summary>{{ t('workItem.outcome') }}</template>
      <div class="outcome-body">
        <WorkReport :report="item.summary" />
      </div>
    </VDisclosure>
    <div
      v-show="!opened"
      class="outcome-preview"
    >
      <span class="outcome-preview-label">{{ t('workItem.outcomePreview') }}</span>
      <p
        v-tooltip.clipped="plainText(item.summary.done)"
        class="outcome-preview-text"
      >
        <RichText
          :source="item.summary.done"
          inline
        />
      </p>
    </div>
    <VButton
      v-if="linked && item.summary_comment_id !== null"
      class="outcome-link"
      variant="ghost"
      @click="viewReport"
      >{{ t('workItem.viewReport') }}</VButton
    >
  </section>
</template>

<style scoped>
.outcome {
  display: grid;
  gap: var(--space-heading-content);
  min-width: 0;
}

.outcome-link {
  justify-self: start;
}

/* The section's name is the toggle, in the type every section's heading is set in, unless the
   host sets another (`--font-outcome-title`). */
.outcome-details {
  --font-disclosure: var(--font-outcome-title, var(--font-heading));
  --space-disclosure-gap: var(--space-heading-content);
}

.outcome-preview {
  display: grid;
  gap: var(--space-label-value);
}

.outcome-preview-label {
  color: var(--color-text-muted);
  font: var(--font-detail);
}

/* Two lines of what was done, then an ellipsis; pointed at while cut, its whole words are laid
   over both lines (`v-tooltip.clipped`), and the report holds it in full. */
.outcome-preview-text {
  display: -webkit-box;
  max-inline-size: var(--rich-line-limit, none);
  margin: 0;
  font: var(--font-reading);
  overflow-wrap: anywhere;
  overflow: hidden;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
}
</style>
