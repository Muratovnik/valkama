<script setup lang="ts">
/**
 * What stands behind the conditions of a task, on its card and over the answers of its review.
 *
 * One line (`data-evidence-line`) counts how many conditions a run checked and how many stand on
 * the agent's word, said even at none of either, so that «3/3 done» is never read as «3 checked».
 * It is the press that opens the conditions, each with its own mark (`data-evidence`, a name of
 * `Evidence`), the check behind it or the reason there is none, and under them the recent runs.
 *
 * The changed files the outcome does not name are a number under the conditions, their list
 * behind it: two hundred of them stood over the conditions and pushed those out of sight.
 *
 * With `linked` a condition is a press that leads to its box on the card (`condition`), and with
 * `opened` the conditions stand open at first.
 */
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'

import { evidenceCounts, evidenceOf } from '@/entities/work-item/utils/conditionEvidence.ts'

import type { WorkItem } from '@/shared/api/planningModel.ts'
import { plainText } from '@/shared/lib/richText.ts'
import type { RichInline } from '@/shared/lib/richText.ts'
import RichInlines from '@/shared/ui/RichInlines.vue'
import RichText from '@/shared/ui/RichText.vue'
import VButton from '@/shared/ui/VButton.vue'
import VDisclosure from '@/shared/ui/VDisclosure.vue'

const props = defineProps<{ item: WorkItem; linked?: boolean; opened?: boolean }>()
const emit = defineEmits<{ condition: [id: string] }>()
const { t, d } = useI18n()
const conditionsOpen = ref(props.opened)
const checks = computed(() => props.item.verification)
const runs = computed(() => checks.value?.runs ?? [])
const paths = computed(() => checks.value?.unmentioned_paths ?? [])
const conditions = computed(() =>
  props.item.checklist.map((step) => ({
    step,
    evidence: evidenceOf(props.item, step),
    proof: step.done ? checks.value?.conditions[step.id] : undefined,
  })),
)
const line = computed(() =>
  t('workItem.evidence.line', {
    n: props.item.checklist.length,
    parts: evidenceCounts(props.item)
      .map(({ kind, n }) => t(`workItem.evidence.count.${kind}`, { n }))
      .join(', '),
  }),
)
/** With no condition to count, what there is instead of them. */
const none = computed(() => t(`workItem.evidence.${runs.value.length ? 'none' : 'noneAtAll'}`))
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
    <VDisclosure
      v-if="conditions.length"
      v-model:open="conditionsOpen"
    >
      <template #summary
        ><span data-evidence-line>{{ line }}</span></template
      >
      <ul class="facts">
        <li
          v-for="{ step, evidence, proof } in conditions"
          :key="step.id"
        >
          <VButton
            v-if="linked"
            variant="text"
            size="inline"
            flush
            @click="emit('condition', step.id)"
            >{{ plainText(step.text) }}</VButton
          >
          <RichText
            v-else
            :source="step.text"
            inline
          />
          <p
            class="fact"
            :data-evidence="evidence"
          >
            {{ t(`workItem.evidence.mark.${evidence}`) }}
            <template v-if="proof && 'command' in proof">
              · <code>{{ proof.command }}</code> · {{ date(proof.recorded_at) }} ·
              {{ t('workItem.checkRevision', { n: proof.revision }) }}
              <code v-if="proof.head">{{ shortHead(proof.head) }}</code>
              <template v-if="proof.exit_code !== null">
                · {{ t('workItem.checkExit', { n: proof.exit_code }) }}</template
              >
            </template>
            <template v-else-if="proof && 'reason' in proof"> · {{ proof.reason }}</template>
          </p>
        </li>
      </ul>
    </VDisclosure>
    <p
      v-else
      class="fact"
      data-evidence-line
    >
      {{ none }}
    </p>
    <VDisclosure v-if="runs.length">
      <template #summary>{{ t('workItem.checkRuns', { n: runs.length }) }}</template>
      <ul class="facts">
        <li
          v-for="run in runs"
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
    <VDisclosure
      v-if="paths.length"
      data-unnamed-files
    >
      <template #summary>{{ t('workItem.evidence.paths', { n: paths.length }) }}</template>
      <ul class="facts">
        <li
          v-for="path in paths"
          :key="path"
        >
          <RichInlines :nodes="fileLink(path)" />
        </li>
      </ul>
    </VDisclosure>
    <p
      v-if="checks?.incomplete"
      class="fact"
    >
      {{ t('workItem.checkIncomplete') }}
    </p>
  </section>
</template>

<style scoped>
.work-checks {
  display: grid;
  gap: var(--space-2);
  min-width: 0;
  overflow-wrap: anywhere;
}

.facts {
  display: grid;
  gap: var(--space-2);
  margin: 0;
}

.fact {
  margin: 0;
  color: var(--color-text-muted);
}
</style>
