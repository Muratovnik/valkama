<script setup lang="ts">
/**
 * A price of the owner's own: a new one, or one of theirs to change or take away.
 *
 * Choosing a model fills its present prices in, so a discount is typed over what it is a
 * discount on; once a price has been typed, another model changes none. What is wrong is said at
 * its field after the first press of «Save», which the focus then goes to, and goes as it is
 * mended. The line over the foot says which requests the price is for and that those already
 * recorded are recounted.
 */
import { computed, nextTick, ref, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'

import OwnPriceRates from '@/pages/settings/components/OwnPriceRates.vue'
import {
  blankDraft,
  draftOf,
  problemsOf,
  ratesOf,
  writeOf,
} from '@/pages/settings/utils/ownPriceDraft.ts'
import type { Problem, Problems, RateKind } from '@/pages/settings/utils/ownPriceDraft.ts'

import { OwnPriceRefusal } from '@/shared/api/pricesApi.ts'
import type { ModelPrices, OwnPrice, OwnPriceWrite } from '@/shared/api/pricesApi.ts'
import { failureMessage, typedFailure } from '@/shared/api/typedFailure.ts'
import { dayFrom, dayOf, localDay } from '@/shared/lib/periodDays.ts'
import { placeFocus } from '@/shared/lib/scriptedFocus.ts'
import ConfirmStrip from '@/shared/ui/ConfirmStrip.vue'
import DialogFrame from '@/shared/ui/DialogFrame.vue'
import SearchCombobox from '@/shared/ui/SearchCombobox.vue'
import ToggleSwitch from '@/shared/ui/ToggleSwitch.vue'
import VButton from '@/shared/ui/VButton.vue'
import VTextInput from '@/shared/ui/VTextInput.vue'

const props = defineProps<{
  /** The price to change; null for a new one. */
  editing: OwnPrice | null
  /** The model a new price is asked for; empty for any. */
  model: string
  prices: ModelPrices
  save: (price: OwnPriceWrite | null, replaces: OwnPrice | null) => Promise<void>
}>()
const emit = defineEmits<{ close: [] }>()
const { t, d, n } = useI18n()

const today = localDay(new Date())
/** A price as the reader's language types it, whole: «0,0125». */
const say = (rate: number) => n(rate, { useGrouping: false, maximumFractionDigits: 9 })
const draft = ref(props.editing ? draftOf(props.editing, say) : blankDraft(props.model, today))
const tried = ref(false)
const busy = ref(false)
const asking = ref(false)
const failure = ref('')
const refused = ref<Problems>({})
const fields = useTemplateRef<HTMLElement>('fields')

const present = computed(() =>
  props.prices.models.find((one) => one.model === draft.value.model.trim()),
)
let typed = props.editing !== null
function fill() {
  const found = present.value
  if (typed || !found?.prices) return
  Object.assign(draft.value, ratesOf({ prices: found.prices, long: found.long }, say))
}
fill()
/** The form as it opened, its own fill in it. */
const said = () => JSON.stringify(draft.value)
const opened = said()
const unsaved = computed(() => said() !== opened)

const others = computed(() => props.prices.own.filter((own) => own !== props.editing))
const problems = computed<Problems>(() =>
  tried.value ? { ...refused.value, ...problemsOf(draft.value, others.value) } : {},
)
function wordsOf(problem: Problem | undefined, field: string) {
  if (!problem) return ''
  if (problem.problem === 'overlap')
    return t('settings.prices.own.problems.overlap', {
      day: problem.about ? d(problem.about, 'longDate') : '',
    })
  return t(`settings.prices.own.problems.${field}.${problem.problem}`)
}
const rateError = (tier: 'long' | 'prices') => (kind: RateKind) =>
  wordsOf(problems.value[`${tier}.${kind}`], 'rate')

const title = computed(() => t(`settings.prices.own.${props.editing ? 'edit' : 'add'}`))
const models = computed(() => props.prices.known.map((name) => ({ value: name, label: name })))
const picked = computed({
  get: () => (draft.value.model ? [draft.value.model] : []),
  set: ([name = '']: string[]) => {
    draft.value.model = name
    refused.value = {}
    fill()
  },
})
const modelHint = computed(() => {
  const name = draft.value.model.trim()
  if (!name) return ''
  if (!props.prices.known.includes(name)) return t('settings.prices.own.unseen')
  const source = present.value?.source
  return source && source !== 'own' ? t(`settings.prices.own.now.${source}`) : ''
})
const note = computed(() => {
  const since = dayOf(draft.value.since)
  if (!since) return ''
  const day = d(dayFrom(since), 'longDate')
  return t(`settings.prices.own.${since > today ? 'later' : 'recount'}`, { day })
})

function edited() {
  typed = true
  refused.value = {}
}

async function write(price: OwnPriceWrite | null) {
  busy.value = true
  failure.value = ''
  try {
    await props.save(price, props.editing)
    emit('close')
  } catch (error) {
    const refusal = error instanceof OwnPriceRefusal ? error.refusal : null
    if (refusal && refusal.field !== 'price') refused.value = { [refusal.field]: refusal }
    else if (refusal?.problem === 'gone') failure.value = t('settings.prices.own.gone')
    else if (refusal?.problem === 'unreadable') failure.value = t('settings.prices.own.unreadable')
    else {
      const { key, params = { code: '' } } = failureMessage(typedFailure(error))
      failure.value = t('settings.prices.own.saveFailed', { reason: t(key, params) })
    }
  } finally {
    busy.value = false
  }
}

async function submit() {
  if (busy.value || asking.value) return
  tried.value = true
  refused.value = {}
  if (!Object.keys(problems.value).length) await write(writeOf(draft.value))
  await nextTick()
  if (Object.keys(problems.value).length)
    placeFocus(fields.value?.querySelector<HTMLElement>('[aria-invalid="true"]'))
}
</script>

<template>
  <DialogFrame
    :title="title"
    :close-label="t('settings.prices.own.cancel')"
    :busy="busy"
    :writing="busy"
    :note="note"
    :error="failure"
    :unsaved="unsaved"
    open
    @close="emit('close')"
    @submit="submit"
  >
    <div
      ref="fields"
      class="own-price-fields"
    >
      <SearchCombobox
        v-model="picked"
        :label="t('settings.prices.own.model')"
        :placeholder="t('settings.prices.own.find')"
        :options="models"
        :empty-label="t('settings.prices.own.noModel')"
        :create-label="(name) => t('settings.prices.own.other', { name })"
        :remove-label="(name) => t('settings.prices.own.unpick', { name })"
        :max="1"
        :hint="modelHint"
        :error="wordsOf(problems.model, 'model')"
        :disabled="busy"
        keep-typed
      />
      <div class="own-price-days">
        <VTextInput
          v-model="draft.since"
          type="date"
          :label="t('settings.prices.own.since')"
          :error="wordsOf(problems.since, 'since')"
          :disabled="busy"
          @update:model-value="refused = {}"
        />
        <VTextInput
          v-model="draft.until"
          type="date"
          :label="t('settings.prices.own.until')"
          :hint="t('settings.prices.own.noEnd')"
          :error="wordsOf(problems.until, 'until')"
          :disabled="busy"
          @update:model-value="refused = {}"
        />
      </div>
      <OwnPriceRates
        v-model="draft.rates"
        data-tier="prices"
        :label="t('settings.prices.own.rates')"
        :error-of="rateError('prices')"
        :disabled="busy"
        @update:model-value="edited"
      />
      <ToggleSwitch
        v-model="draft.long"
        class="own-price-long"
        :label="t('settings.prices.own.long')"
        :on-label="t('settings.prices.own.long')"
        :off-label="t('settings.prices.own.long')"
        :disabled="busy"
        @update:model-value="edited"
      />
      <template v-if="draft.long">
        <VTextInput
          v-model="draft.above"
          inputmode="numeric"
          autocomplete="off"
          :label="t('settings.prices.own.above')"
          :error="wordsOf(problems['long.above'], 'above')"
          :disabled="busy"
          @update:model-value="edited"
        />
        <OwnPriceRates
          v-model="draft.longRates"
          data-tier="long"
          :label="t('settings.prices.own.longRates')"
          :error-of="rateError('long')"
          :disabled="busy"
          @update:model-value="edited"
        />
      </template>
      <ConfirmStrip
        v-if="asking"
        tone="danger"
        :message="t('settings.prices.own.removeAsk')"
        :cancel-label="t('settings.prices.own.removeKeep')"
        :confirm-label="t('settings.prices.own.removeGo')"
        @cancel="asking = false"
        @confirm="write(null)"
      />
    </div>
    <template #footer="{ leave }">
      <VButton
        v-if="editing && !asking"
        class="own-price-remove"
        variant="danger"
        :disabled="busy"
        @click="asking = true"
        >{{ t('settings.prices.own.remove') }}</VButton
      >
      <VButton
        :disabled="busy"
        @click="leave"
        >{{ t('settings.prices.own.cancel') }}</VButton
      >
      <VButton
        variant="primary"
        type="submit"
        :disabled="busy || asking"
        >{{ t('settings.prices.own.save') }}</VButton
      >
    </template>
  </DialogFrame>
</template>

<style scoped>
.own-price-fields {
  display: grid;
  gap: var(--space-4);
  min-width: 0;
}

.own-price-days {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(9rem, 100%), 1fr));
  gap: var(--space-3);
}

.own-price-long {
  justify-self: start;
}

.own-price-remove {
  margin-inline-end: auto;
}
</style>
