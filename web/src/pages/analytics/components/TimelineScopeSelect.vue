<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import {
  addressFits,
  checkTimelineSelection,
  MAX_TIMELINE_ID,
  MAX_TIMELINE_REFERENCES,
  TIMELINE_SCOPES,
} from '@/shared/api/analyticsAddress.ts'
import type {
  AnalyticsView,
  TimelineScope,
  TimelineSelection,
} from '@/shared/api/analyticsAddress.ts'
import ChoiceSelect from '@/shared/ui/ChoiceSelect.vue'
import VButton from '@/shared/ui/VButton.vue'
import VTextInput from '@/shared/ui/VTextInput.vue'

const props = defineProps<{ view: AnalyticsView; allowAll?: boolean; stateBytes?: number }>()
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
const draft = computed(() => {
  const scope = draftScope.value
  if (scope === 'all') return { selection: undefined }
  const values = draftReferences.value.split(/[,\s]+/u)
  const result = checkTimelineSelection(scope, values)
  if ('error' in result) return result
  const view = { ...props.view, timeline: result.selection, timelineMoment: undefined }
  return addressFits(view, props.stateBytes) ? result : { error: 'full' as const }
})
const inputError = computed(() => {
  const result = draft.value
  if (!('error' in result)) return ''
  if (result.error === 'empty')
    return refused.value || draftReferences.value ? t('analytics.timeline.invalidScope') : ''
  if (result.error === 'single') return t('analytics.timeline.single')
  if (result.error === 'many')
    return t('analytics.timeline.many', { limit: MAX_TIMELINE_REFERENCES })
  if (result.error === 'long') {
    const key =
      draftScope.value === 'items' ? 'analytics.timeline.long' : 'analytics.timeline.longId'
    return t(key, { index: result.index, limit: MAX_TIMELINE_ID })
  }
  return t('analytics.timeline.full')
})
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
  const result = draft.value
  if ('error' in result) refused.value = true
  else emit('selection', result.selection)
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
      :disabled="Boolean(inputError)"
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
