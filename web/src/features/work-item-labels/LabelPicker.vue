<script setup lang="ts">
/**
 * The picker labels are chosen with: the space's labels, the most used first, a check on each
 * chosen one, and the typed words added as a new one. With `choices` it offers those alone and
 * adds nothing new, as where a label is taken off.
 *
 * What it opened with stays in its place while it is open: a label taken off its last item
 * leaves the space's labels at once, and the press that would put it back needs its row.
 *
 * Where the picker is a field of a form, `keepTyped` and `typed` are the field's own
 * (`SearchCombobox`): a label typed and not yet chosen is kept as focus leaves.
 */
import { computed, useTemplateRef } from 'vue'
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

defineExpose({ show: () => field.value?.show() })
</script>

<template>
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
    :keep-typed="keepTyped"
    @typed="(label) => emit('typed', label)"
    @update:model-value="(next) => emit('labels', next)"
  />
</template>
