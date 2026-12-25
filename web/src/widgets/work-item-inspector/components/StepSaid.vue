<script setup lang="ts">
/**
 * The line under a condition: who holds it, or did it where that is not who the card and the
 * conditions above name already, and the check behind it when one is recorded.
 *
 * A tick nobody checked says nothing more: that is the ordinary one, and how many of the ticks a
 * run checked stands once in the list's heading. A recorded check is a word that opens what was
 * run, when and on which revision (`data-evidence`, a name of `Evidence`); a condition with a
 * reason instead of a check says the reason.
 */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import CheckRun from '@/entities/work-item/components/CheckRun.vue'
import { evidenceOf, namesAnother } from '@/entities/work-item/utils/conditionEvidence.ts'

import type { WorkItem } from '@/shared/api/planningModel.ts'
import { actorName } from '@/shared/lib/actor.ts'
import SessionLink from '@/shared/ui/SessionLink.vue'
import VDisclosure from '@/shared/ui/VDisclosure.vue'

const props = defineProps<{ item: WorkItem; step: WorkItem['checklist'][number] }>()
const { t } = useI18n()

/** Who the step names: its holder while it is open, whoever did it once it is done. */
const holder = computed(() => {
  const { item, step } = props
  if (!step.done) return step.claimed_by
  return namesAnother(item, step) ? step.done_by : ''
})
/** Under a done condition the name alone says who did it; a reader who hears it hears the verb. */
const holderKey = computed(() => (props.step.done ? 'workItem.stepDoneBy' : 'workItem.stepHeldBy'))
const evidence = computed(() => evidenceOf(props.item, props.step))
const recorded = computed(() =>
  props.step.done ? props.item.verification?.conditions[props.step.id] : undefined,
)
const proof = computed(() =>
  recorded.value && 'command' in recorded.value ? recorded.value : undefined,
)
const reason = computed(() =>
  recorded.value && 'reason' in recorded.value ? recorded.value.reason : '',
)
</script>

<template>
  <div
    v-if="holder || proof || reason"
    class="step-said"
  >
    <span
      v-if="holder"
      class="step-holder"
      ><span :class="{ 'visually-hidden': step.done }">{{ t(holderKey) }}</span>
      <SessionLink
        :session="step.executor?.session"
        :agent="step.executor?.agent"
        :client="step.executor?.family"
        :fallback="actorName(holder)"
    /></span>
    <span
      v-if="reason"
      :data-evidence="evidence"
      >{{ t('workItem.evidence.skipped', { reason }) }}</span
    >
    <VDisclosure
      v-if="proof"
      :data-evidence="evidence"
    >
      <template #summary>{{ t(`workItem.evidence.mark.${proof.state}`) }}</template>
      <CheckRun :run="proof" />
    </VDisclosure>
  </div>
</template>

<style scoped>
/* Who did it and the check behind it, on one line where the row holds both. The name is as quiet
   as its line: in the page's ink it read louder than the condition, which is muted once done. */
.step-said {
  --font-disclosure: var(--font-detail);
  --session-ink: currentcolor;

  display: flex;
  flex-wrap: wrap;
  gap: 0 var(--space-3);
  align-items: start;
  min-width: 0;
  color: var(--color-text-tertiary);
  font: var(--font-detail);
  overflow-wrap: anywhere;
}

/* What it says beside the holder is never cut, and the holder gives way. */
.step-holder {
  display: flex;
  gap: var(--space-1);
  align-items: center;
  min-width: 0;
  white-space: nowrap;
}
</style>
