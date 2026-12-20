<script setup lang="ts">
/** Observed shell checks and the conditions they support, on the inspector and review request. */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import type { WorkItem } from '@/shared/api/planningModel.ts'
import type { RichInline } from '@/shared/lib/richText.ts'
import RichInlines from '@/shared/ui/RichInlines.vue'
import VDisclosure from '@/shared/ui/VDisclosure.vue'

const props = defineProps<{ item: WorkItem }>()
const { t, d } = useI18n()
const checks = computed(() => props.item.verification)
const conditions = computed(() =>
  props.item.checklist.flatMap((step) => {
    const result = checks.value?.conditions[step.id]
    return result ? [{ step, result }] : []
  }),
)
/** When a check was recorded; a value that is no time is shown as it came, not as «Invalid Date». */
function date(value: string): string {
  const moment = new Date(value)
  return Number.isNaN(moment.valueOf()) ? value : d(moment, 'numericMoment')
}
const fileLink = (path: string): RichInline[] => [
  {
    kind: 'reference',
    code: true,
    reference: { kind: 'document', strength: 'strong', value: path },
  },
]
const shortHead = (head: string) => head.slice(0, 12)
</script>

<template>
  <section
    class="work-checks"
    :aria-label="t('workItem.checkEvidence')"
  >
    <strong>{{ t('workItem.checkEvidence') }}</strong>
    <p
      v-if="!checks"
      class="fact"
    >
      {{ t('workItem.checkEmpty') }}
    </p>
    <template v-else>
      <dl
        v-if="conditions.length"
        class="fact"
      >
        <template
          v-for="{ step, result } in conditions"
          :key="step.id"
        >
          <dt class="term">{{ step.text }}</dt>
          <dd class="fact value">
            {{ t(`workItem.checkState.${result.state}`) }}
            <template v-if="'command' in result">
              · <code>{{ result.command }}</code> · {{ date(result.recorded_at) }} ·
              {{ t('workItem.checkRevision', { n: result.revision }) }}
              <code v-if="result.head">{{ shortHead(result.head) }}</code>
              <template v-if="result.exit_code !== null">
                · {{ t('workItem.checkExit', { n: result.exit_code }) }}</template
              >
            </template>
            <template v-else-if="'reason' in result"> · {{ result.reason }}</template>
          </dd>
        </template>
      </dl>
      <VDisclosure v-if="checks.runs.length">
        <template #summary>{{ t('workItem.checkRuns', { n: checks.runs.length }) }}</template>
        <ul class="fact">
          <li
            v-for="run in checks.runs"
            :key="run.id"
          >
            {{ t(`workItem.checkState.${run.state}`) }} · <code>{{ run.command }}</code> ·
            {{ date(run.recorded_at) }} · {{ t('workItem.checkRevision', { n: run.revision }) }}
            <code v-if="run.head">{{ shortHead(run.head) }}</code>
            <template v-if="run.exit_code !== null">
              · {{ t('workItem.checkExit', { n: run.exit_code }) }}</template
            >
          </li>
        </ul>
      </VDisclosure>
      <div v-if="checks.unmentioned_paths.length">
        {{ t('workItem.checkPaths') }}
        <ul class="fact">
          <li
            v-for="path in checks.unmentioned_paths"
            :key="path"
          >
            <RichInlines :nodes="fileLink(path)" />
          </li>
        </ul>
      </div>
      <p
        v-if="checks.incomplete"
        class="fact"
      >
        {{ t('workItem.checkIncomplete') }}
      </p>
    </template>
  </section>
</template>

<style scoped>
.work-checks {
  display: grid;
  gap: var(--space-2);
  min-width: 0;
  overflow-wrap: anywhere;
}

.fact {
  margin: 0;
}

.value {
  color: var(--color-text-muted);
}

.term:not(:first-child) {
  margin-block-start: var(--space-2);
}
</style>
