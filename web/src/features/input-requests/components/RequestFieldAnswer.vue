<script setup lang="ts">
/**
 * A saved answer shows the chosen rows first. Other options open for reading.
 *
 * Your own option stands as a chosen row with its words under it, and only where it was
 * used: the row was on offer everywhere and says nothing where it was left alone. A comment
 * is a quote under the field, named on screen as the comment on the whole question is. A
 * field with nothing given says so, as an older answer may have left one with a comment
 * standing in for it.
 *
 * Where the chosen option carried Valkama writes, its row says how each ended (`results`).
 */
import { computed, useId } from 'vue'
import { useI18n } from 'vue-i18n'

import RequestSavedOptions from '@/features/input-requests/components/RequestSavedOptions.vue'
import { fieldOptions } from '@/features/input-requests/utils/answerDisplay.ts'

import type { InputAnswers, InputRequestField } from '@/shared/api/inputRequestModel.ts'
import type { OptionActionResult } from '@/shared/api/optionActionModel.ts'
import DataEmptyState from '@/shared/ui/DataEmptyState.vue'
import RichText from '@/shared/ui/RichText.vue'

const props = defineProps<{
  /** Set off by its words alone, where the question has this one text field to read. */
  bareText: boolean
  field: InputRequestField
  note: string | undefined
  own: string | undefined
  value: InputAnswers[string] | undefined
  findings?: boolean
  /** How the writes of the chosen option ended; only where the answer carried some out. */
  results?: readonly OptionActionResult[]
}>()
const { t } = useI18n()
const labelId = useId()
const isText = computed(() => props.field.type === 'text')
const options = computed(() => fieldOptions(props.field, t))
const given = computed(() => {
  const value = props.value
  if (props.own) return true
  return Array.isArray(value) ? value.length > 0 : value !== undefined && value !== ''
})
const textValue = computed(() => (typeof props.value === 'string' ? props.value : ''))
</script>

<template>
  <div
    class="request-answer"
    role="group"
    :aria-labelledby="labelId"
  >
    <p
      :id="labelId"
      class="request-answer-label"
      :class="{ 'visually-hidden': isText && bareText }"
    >
      {{ field.label }}
    </p>
    <template v-if="isText">
      <RichText
        v-if="given"
        class="request-answer-text"
        :source="textValue"
      />
      <DataEmptyState
        v-else
        :title="t('requests.noAnswer')"
        inline
      />
    </template>
    <template v-else>
      <RequestSavedOptions
        :options="options"
        :own="own"
        :results="results"
        :value="value"
        :excluded="findings"
      />
      <DataEmptyState
        v-if="!given && !findings"
        :title="t('requests.noAnswer')"
        inline
      />
    </template>
    <blockquote
      v-if="note"
      class="request-answer-note"
      :aria-label="t('requests.fieldNote')"
    >
      <span class="request-answer-note-label">{{ t('requests.fieldNote') }}</span>
      <RichText :source="note" />
    </blockquote>
  </div>
</template>

<style scoped>
.request-answer {
  display: grid;
  gap: var(--space-1);
  min-width: 0;
}

.request-answer-label {
  margin: 0;
  color: var(--color-text-muted);
  font: var(--font-field-label);
  overflow-wrap: anywhere;
}

.request-answer-text {
  font: var(--font-editor);
}

/* A quote under the field, set in as a reply to a prompt is, and signed as the comment on
   the whole question is: its words on screen, over the text. */
.request-answer-note {
  display: grid;
  gap: var(--space-half);
  min-width: 0;
  padding-inline-start: var(--space-2);
  margin: var(--space-1) 0 0;
  border-inline-start: 1px solid var(--color-rule-strong);
  color: var(--color-text-muted);
  font: var(--font-detail);
}

.request-answer-note-label {
  font: var(--font-field-label);
}
</style>
