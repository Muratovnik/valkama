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
const inputLabel = computed(() => {
  if (draftScope.value === 'session') return t('analytics.timeline.sessionId')
  if (draftScope.value === 'goal') return t('analytics.timeline.goal')
  if (draftScope.value === 'item') return t('analytics.timeline.reference')
  return t('analytics.timeline.references')
})
const inputHint = computed(() =>
  draftScope.value === 'items' ? t('analytics.timeline.list') : inputLabel.value,
)
const shortHint = computed(() =>
  draftScope.value === 'session' ? t('analytics.timeline.shortId') : inputLabel.value,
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
      :placeholder="inputHint"
      :short-placeholder="shortHint"
      :error="inputError"
      hide-label
      @update:model-value="refused = false"
    />
    <VButton
      class="timeline-submit"
      type="submit"
      variant="primary"
      >{{ applyLabel }}</VButton
    >
  </form>
</template>

<style scoped>
.timeline-selection {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
  align-items: start;
  min-width: 0;
  container: timeline-form / inline-size;
}

.timeline-references {
  flex: 1 1 14rem;
  min-width: 0;
}

/* Keep the choice and reference on one line on phones. Submit uses the next full line. */
@container timeline-form (width < 32rem) {
  .timeline-references {
    flex-basis: 7rem;

    & + .timeline-submit {
      flex-basis: 100%;
    }
  }
}
</style>
