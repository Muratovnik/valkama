<script setup lang="ts">
/**
 * What the record of a task's checks adds to its conditions: the recent runs, and how many
 * changed files its outcome does not name, each list behind its own line. The check behind one
 * condition stands under that condition (`StepSaid`), so nothing here says a condition again.
 *
 * With neither there is nothing to draw. That a part of the changes could not be read is said
 * where it matters, over the files it leaves short.
 */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import CheckRun from '@/entities/work-item/components/CheckRun.vue'

import type { WorkItem } from '@/shared/api/planningModel.ts'
import type { RichInline } from '@/shared/lib/richText.ts'
import RichInlines from '@/shared/ui/RichInlines.vue'
import VDisclosure from '@/shared/ui/VDisclosure.vue'

const props = defineProps<{ item: WorkItem }>()
const { t } = useI18n()
const checks = computed(() => props.item.verification)
const runs = computed(() => checks.value?.runs ?? [])
const paths = computed(() => checks.value?.unmentioned_paths ?? [])
const fileLink = (path: string): RichInline[] => [
  {
    kind: 'reference',
    code: true,
    reference: { kind: 'document', strength: 'strong', value: path },
  },
]
</script>

<template>
  <section
    v-if="runs.length || paths.length"
    class="work-checks"
    :aria-label="t('workItem.checkEvidence')"
  >
    <VDisclosure v-if="runs.length">
      <template #summary>{{ t('workItem.checkRuns', { n: runs.length }) }}</template>
      <ul class="facts">
        <li
          v-for="run in runs"
          :key="run.id"
        >
          {{ t(`workItem.checkState.${run.state}`) }}
          <CheckRun :run="run" />
        </li>
      </ul>
    </VDisclosure>
    <VDisclosure
      v-if="paths.length"
      data-unnamed-files
    >
      <template #summary>{{ t('workItem.evidence.paths', { n: paths.length }) }}</template>
      <p
        v-if="checks?.incomplete"
        class="incomplete"
      >
        {{ t('workItem.checkIncomplete') }}
      </p>
      <ul class="facts">
        <li
          v-for="path in paths"
          :key="path"
        >
          <RichInlines :nodes="fileLink(path)" />
        </li>
      </ul>
    </VDisclosure>
  </section>
</template>

<style scoped>
.work-checks {
  --font-disclosure: var(--font-detail);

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

.incomplete {
  margin: 0 0 var(--space-2);
  color: var(--color-text-muted);
}
</style>
