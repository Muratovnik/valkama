<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import { tokenOfKey } from '@/features/work-filter/filterOptions.ts'

import type { WorkFilter } from '@/entities/work-item/utils/workFilter.ts'

import { PERIODS } from '@/shared/lib/periodDays.ts'
import ChoiceSelect from '@/shared/ui/ChoiceSelect.vue'

const filter = defineModel<WorkFilter>('filter', { required: true })
const { t } = useI18n()
const options = computed(() => [
  { label: t('workItem.filter.none'), value: '' },
  ...PERIODS.map((value) => ({ value, label: t(`workItem.filter.closedIn.${value}`) })),
])
function change(value: string) {
  const token = tokenOfKey(`closed:${value}`, 'closed', filter.value)
  const next = { ...filter.value }
  if (token?.facet === 'closed') next.closed = token.closed
  else delete next.closed
  filter.value = next
}
const event = computed({
  get: () => filter.value.closed?.event ?? 'closed',
  set: (value: string) => {
    if (!filter.value.closed) return
    const { period, from, to } = filter.value.closed
    filter.value = {
      ...filter.value,
      closed: { period, from, to, ...(value === 'created' ? { event: 'created' as const } : {}) },
    }
  },
})
const events = computed(() =>
  ['closed', 'created'].map((value) => ({ value, label: t(`workItem.filter.${value}`) })),
)
</script>
<template>
  <ChoiceSelect
    size="compact"
    :label="t('workItem.filter.period')"
    :model-value="filter.closed?.period ?? ''"
    :options="options"
    @update:model-value="change"
  />
  <ChoiceSelect
    v-if="filter.closed"
    v-model="event"
    size="compact"
    :label="t('workItem.filter.event')"
    :options="events"
  />
</template>
