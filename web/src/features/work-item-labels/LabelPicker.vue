<script setup lang="ts">
/**
 * The picker labels are chosen with: the space's labels, the most used first, a check on each
 * chosen one, and the typed words added as a new one. With `choices` it offers those alone and
 * adds nothing new, as where a label is taken off.
 *
 * What it opened with stays in its place while it is open: a label taken off its last item
 * leaves the space's labels at once, and the press that would put it back needs its row.
 *
 * Where the picker is a field of a form, `keepTyped` keeps a label typed and not yet chosen when
 * focus leaves the field: a press on the form's button took the words with it. `typed` says
 * which label that would be, so the button can be pressed at all.
 */
import { computed, ref, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'

import { injectSpaceLabels } from '@/features/work-item-labels/spaceLabels.ts'

import { useLabelError } from '@/entities/work-item/composables/useLabelError.ts'

import { MAX_LABELS } from '@/shared/api/planningModel.ts'
import type { ChoiceOption } from '@/shared/ui/choiceControls.ts'
import SearchCombobox from '@/shared/ui/SearchCombobox.vue'

const props = defineProps<{
  label: string
  labels: readonly string[]
  /** The only labels to choose from; without it, the space's, and any new one. */
  choices?: readonly string[]
  /** What the list says while it holds nothing; the space's own words without it. */
  emptyLabel?: string
  hideLabel?: boolean
  keepTyped?: boolean
}>()
const emit = defineEmits<{
  /** What the labels should become: one more, or one fewer. */
  labels: [labels: string[]]
  /** The label the words in the field would add if focus left now; empty for none. */
  typed: [label: string]
}>()

const { t } = useI18n()
const labelError = useLabelError()
const known = injectSpaceLabels()
const field = useTemplateRef<{ show: () => void }>('field')
const offered = [...known.value, ...props.labels]
const options = computed<ChoiceOption[]>(() => {
  const names = props.choices ?? [...offered, ...known.value, ...props.labels]
  return [...new Set(names)].map((label) => ({ value: label, label }))
})
const chosen = computed(() => [...props.labels])
const removeLabel = (label: string) => t('compose.removeLabel', { label })
const addLabel = (label: string) => t('compose.addLabel', { label })
const createLabel = computed(() => (props.choices ? undefined : addLabel))
const createError = computed(() => (props.choices ? undefined : labelError))

/** The label the words stand for: one of the list whatever their case, or a new one. */
const words = ref('')
function meant(): string {
  const text = words.value.trim()
  if (!text || props.labels.length >= MAX_LABELS) return ''
  const folded = text.toLocaleLowerCase()
  const listed = options.value.find((option) => option.label.toLocaleLowerCase() === folded)
  if (listed) return props.labels.includes(listed.value) ? '' : listed.value
  return props.choices || labelError(text) ? '' : text
}
function type(text: string) {
  words.value = text
  if (props.keepTyped) emit('typed', meant())
}
function choose(labels: string[]) {
  type('')
  emit('labels', labels)
}
function leave() {
  const label = props.keepTyped ? meant() : ''
  type('')
  if (label) emit('labels', [...props.labels, label])
}

defineExpose({ show: () => field.value?.show() })
</script>

<template>
  <!-- Escape takes the typed words back, so they are not kept as focus leaves later. -->
  <SearchCombobox
    ref="field"
    :model-value="chosen"
    :label="label"
    :options="options"
    :empty-label="emptyLabel ?? t('compose.labelsEmpty')"
    :create-label="createLabel"
    :remove-label="removeLabel"
    :max="MAX_LABELS"
    :create-error="createError"
    :hide-label="hideLabel"
    @search="type"
    @update:model-value="choose"
    @focusout="leave"
    @keydown.capture.esc="type('')"
  />
</template>
