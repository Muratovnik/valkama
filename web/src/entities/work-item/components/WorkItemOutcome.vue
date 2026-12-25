<script setup lang="ts">
/**
 * What the task came to: the first words of what was done, and the whole report behind the heading. On
 * the card it stands in, and over the answers of its review, wherever that is read.
 *
 * Open work that is not under review came back with it, or is still at it: the heading says the
 * outcome was recorded earlier, so what an earlier close said is not read as where the work stands.
 * On work nobody did, the first words are followed by why: they say no more than that it is
 * cancelled.
 *
 * `linked` offers the way to the same report in the card's discussion, where one is beside it.
 */
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'

import WorkReport from '@/entities/work-item/components/WorkReport.vue'

import type { WorkItem } from '@/shared/api/planningModel.ts'
import { moveFocus } from '@/shared/lib/moveFocus.ts'
import { plainText } from '@/shared/lib/richText.ts'
import RichText from '@/shared/ui/RichText.vue'
import { vTooltip } from '@/shared/ui/tooltipAnchors.ts'
import VButton from '@/shared/ui/VButton.vue'
import VDisclosure from '@/shared/ui/VDisclosure.vue'

const props = defineProps<{
  item: Pick<WorkItem, 'open' | 'state' | 'summary' | 'summary_comment_id'>
  linked?: boolean
}>()
const { t } = useI18n()
const heading = computed(() => {
  const earlier = props.item.open && props.item.state?.category !== 'review'
  return t(earlier ? 'workItem.outcomeEarlier' : 'workItem.outcome')
})
/** The first paragraph: run into the next one, a finished sentence ended in dots. */
const firstOf = (text = '') => text.trim().split(/\n\s*\n/u)[0]
const opening = computed(() => {
  const { state, summary } = props.item
  const why = state?.category === 'cancelled' ? firstOf(summary?.why) : ''
  return [firstOf(summary?.done), why].filter(Boolean).join(' ')
})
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
      heading="h3"
    >
      <template #summary>{{ heading }}</template>
      <div class="outcome-body">
        <WorkReport :report="item.summary" />
      </div>
    </VDisclosure>
    <div
      v-show="!opened"
      class="outcome-preview"
    >
      <p
        v-tooltip.clipped="plainText(opening)"
        class="outcome-preview-text"
      >
        <RichText
          :source="opening"
          inline
        />
      </p>
    </div>
    <VButton
      v-if="linked && item.summary_comment_id !== null"
      class="outcome-link"
      size="compact"
      variant="text"
      flush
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

/* The section's name is the toggle, in the type every section's heading is set in. */
.outcome-details {
  --font-disclosure: var(--font-heading);
  --space-disclosure-gap: var(--space-heading-content);
}

/* Two lines of what was done, then an ellipsis; pointed at while cut, its whole words are laid
   over both lines (`v-tooltip.clipped`), and the report holds it in full. */
.outcome-preview-text {
  display: -webkit-box;
  margin: 0;
  font: var(--font-reading);
  overflow-wrap: anywhere;
  overflow: hidden;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
}
</style>
