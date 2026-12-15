<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'

import { useMediaQuery } from '@vueuse/core'

import type { ChoiceOption } from '@/shared/ui/choiceControls'
import ChoiceSelect from '@/shared/ui/ChoiceSelect.vue'
import type { TooltipBody as SummaryBody } from '@/shared/ui/tooltipAnchors.ts'
import TooltipBody from '@/shared/ui/TooltipBody.vue'
import VDisclosure from '@/shared/ui/VDisclosure.vue'

const props = defineProps<{
  initial: string
  options: readonly ChoiceOption[]
  choiceLabel?: string
  bodyFor: (key: string) => SummaryBody | undefined
}>()

const { t } = useI18n()
const touch = useMediaQuery('(any-pointer: coarse)')
const open = ref(false)
const requested = ref('')
const selected = computed(() => {
  const match = props.options.find((option) => option.value === requested.value)
  return match?.value ?? props.initial
})
const body = computed(() => (open.value ? props.bodyFor(selected.value) : undefined))
</script>

<template>
  <VDisclosure
    v-if="touch"
    v-model:open="open"
    class="reach-grow"
  >
    <template #summary>{{ t('chartSummary.label') }}</template>
    <div
      v-if="open"
      class="chart-touch-summary-body"
    >
      <ChoiceSelect
        v-if="options.length > 1"
        :model-value="selected"
        :options="options"
        :label="choiceLabel ?? t('chartSummary.period')"
        @update:model-value="requested = $event"
      />
      <TooltipBody
        v-if="body"
        :body="body"
      />
    </div>
  </VDisclosure>
</template>

<style scoped src="@/shared/ui/reach.css"></style>

<style scoped>
.chart-touch-summary-body {
  display: grid;
  gap: var(--space-2);
  min-inline-size: 0;
}
</style>
