<script setup lang="ts">
/** The prices of one length of request: a field for each kind of token, two or three to a line. */
import { useI18n } from 'vue-i18n'

import { RATE_KINDS } from '@/pages/settings/utils/ownPriceDraft.ts'
import type { RateDraft, RateKind } from '@/pages/settings/utils/ownPriceDraft.ts'

import VTextInput from '@/shared/ui/VTextInput.vue'

defineProps<{
  disabled: boolean
  label: string
  errorOf: (kind: RateKind) => string
}>()
const rates = defineModel<RateDraft>({ required: true })
const { t } = useI18n()

/** A cache write is the one kind that may go without a price, and says what that means. */
const hintOf = (kind: RateKind) =>
  kind === 'cache_write_5m' || kind === 'cache_write_1h' ? t('settings.prices.own.noRate') : ''

function type(kind: RateKind, typed: string) {
  rates.value = { ...rates.value, [kind]: typed }
}
</script>

<template>
  <fieldset class="own-price-rates">
    <legend class="own-price-legend">{{ label }}</legend>
    <VTextInput
      v-for="kind in RATE_KINDS"
      :key="kind"
      inputmode="decimal"
      autocomplete="off"
      :data-rate="kind"
      :label="t(`settings.prices.own.kinds.${kind}`)"
      :hint="hintOf(kind)"
      :error="errorOf(kind)"
      :model-value="rates[kind]"
      :disabled="disabled"
      @update:model-value="(typed) => type(kind, typed)"
    />
  </fieldset>
</template>

<style scoped>
.own-price-rates {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(9rem, 100%), 1fr));
  gap: var(--space-3);
  min-width: 0;
  padding: 0;
  margin: 0;
  border: 0;
}

.own-price-legend {
  padding: 0;
  margin-block-end: var(--space-2);
  color: var(--color-text);
  font: var(--font-label);
}
</style>
