<script setup lang="ts">
/**
 * Whose time a section reads, on one line over it: what is chosen among, and the names
 * themselves in a field that finds them (`useTimelineScope`). A choice is taken as it is made.
 */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import type { ScopeKind, useTimelineScope } from '@/pages/analytics/composables/useTimelineScope.ts'

import ChoiceSelect from '@/shared/ui/ChoiceSelect.vue'
import SearchCombobox from '@/shared/ui/SearchCombobox.vue'

const props = defineProps<{
  scope: ReturnType<typeof useTimelineScope>
  /** The whole period is a choice too. */
  allowAll?: boolean
}>()
const { t } = useI18n()

const KINDS: readonly ScopeKind[] = ['all', 'session', 'work']
const kinds = computed(() =>
  KINDS.filter((kind) => props.allowAll || kind !== 'all').map((value) => ({
    value,
    label: t(`analytics.timeline.scopes.${value}`),
  })),
)
const kind = computed(() => props.scope.kind.value)
const field = computed(() => ({
  emptyLabel: props.scope.emptyLabel.value,
  error: props.scope.refused.value,
  label: t(`analytics.timeline.scopes.${kind.value}`),
  options: props.scope.listed.value,
  waiting: props.scope.waiting.value,
}))
const one = computed(() => props.scope.chosen.value[0] ?? '')
const several = computed(() => [...props.scope.chosen.value])
const removal = (name: string) => t('analytics.timeline.find.remove', { name })

const chooseOne = (id: string) => props.scope.choose(id ? [id] : [])

function chooseKind(value: string) {
  const next = KINDS.find((entry) => entry === value)
  if (next) props.scope.chooseKind(next)
}
</script>

<template>
  <div class="timeline-scope">
    <ChoiceSelect
      :model-value="kind"
      :label="t('analytics.timeline.scopeLabel')"
      :options="kinds"
      @update:model-value="chooseKind"
    />
    <SearchCombobox
      v-if="kind === 'session'"
      key="session"
      class="timeline-scope-names"
      v-bind="field"
      :model-value="one"
      :placeholder="t('analytics.timeline.find.session')"
      hide-label
      @update:model-value="chooseOne"
    />
    <SearchCombobox
      v-else-if="kind === 'work'"
      key="work"
      class="timeline-scope-names"
      v-bind="field"
      :max="scope.max"
      :model-value="several"
      :placeholder="t('analytics.timeline.find.work')"
      :remove-label="removal"
      hide-label
      @update:model-value="scope.choose"
    />
  </div>
</template>

<style scoped>
.timeline-scope {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
  align-items: start;
  min-width: 0;
}

/* A conversation's name in reading width: across the panel it stood a field a metre long. */
.timeline-scope-names {
  flex: 1 1 14rem;
  min-width: 0;
  max-inline-size: var(--size-reading-column);
}
</style>
