<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { addressFits, TIMELINE_SCOPES, timelineSelection } from '@/shared/api/analyticsAddress.ts'
import type {
  AnalyticsView,
  TimelineScope,
  TimelineSelection,
} from '@/shared/api/analyticsAddress.ts'
import ChoiceSelect from '@/shared/ui/ChoiceSelect.vue'
import VButton from '@/shared/ui/VButton.vue'
import VTextInput from '@/shared/ui/VTextInput.vue'

const props = defineProps<{ view: AnalyticsView; allowAll?: boolean }>()
const emit = defineEmits<{ selection: [selection?: TimelineSelection] }>()
const { t } = useI18n()
const draftScope = ref<TimelineScope | 'all'>(props.allowAll ? 'all' : 'session')
const draftReferences = ref('')
const refused = ref(false)
const inputLabel = computed(() =>
  t(
    draftScope.value === 'session'
      ? 'analytics.timeline.sessionId'
      : 'analytics.timeline.references',
  ),
)
const inputError = computed(() =>
  refused.value ? t('analytics.timeline.invalidScope') : undefined,
)
const applyLabel = computed(() =>
  t(props.allowAll ? 'analytics.waits.apply' : 'analytics.timeline.apply'),
)
const options = computed(() => [
  ...(props.allowAll ? [{ value: 'all' as const, label: t('analytics.waits.all') }] : []),
  ...TIMELINE_SCOPES.map((value) => ({ value, label: t(`analytics.timeline.scopes.${value}`) })),
])

watch(
  () => props.view.timeline,
  (selection) => {
    draftScope.value = selection?.scope ?? (props.allowAll ? 'all' : 'session')
    draftReferences.value = selection?.references.join(', ') ?? ''
    refused.value = false
  },
  { immediate: true },
)

function chooseScope(value: string) {
  const choice = options.value.find((option) => option.value === value)
  if (choice) draftScope.value = choice.value
  refused.value = false
}

function show() {
  const scope = draftScope.value
  if (scope === 'all') {
    emit('selection')
    return
  }
  const values =
    scope === 'items' ? draftReferences.value.split(/[,\s]+/u) : [draftReferences.value]
  const selection = timelineSelection(scope, values)
  refused.value = selection === null || !addressFits({ ...props.view, timeline: selection })
  if (selection && !refused.value) emit('selection', selection)
}
</script>

<template>
  <form
    class="timeline-selection"
    @submit.prevent="show"
  >
    <ChoiceSelect
      :model-value="draftScope"
      :label="t('analytics.timeline.scopeLabel')"
      :options="options"
      @update:model-value="chooseScope"
    />
    <VTextInput
      v-if="draftScope !== 'all'"
      v-model="draftReferences"
      class="timeline-references"
      :label="inputLabel"
      :error="inputError"
      @update:model-value="refused = false"
    />
    <VButton type="submit">{{ applyLabel }}</VButton>
  </form>
</template>

<style scoped>
.timeline-selection {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-3);
  align-items: end;
  min-width: 0;
  padding: var(--space-3);
  background: var(--color-surface);
  border-radius: var(--radius-card);
}

.timeline-references {
  flex: 1 1 14rem;
  min-width: 0;
  max-width: 32rem;
}
</style>
