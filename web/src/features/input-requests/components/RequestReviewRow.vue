<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import RequestField from '@/features/input-requests/components/RequestField.vue'
import RequestVerdictRow from '@/features/input-requests/components/RequestVerdictRow.vue'
import type { useFolds } from '@/features/input-requests/composables/useFolds.ts'
import { childrenOf, chooseVerdict, wayOf } from '@/features/input-requests/utils/reviewForm.ts'
import type { Verdict } from '@/features/input-requests/utils/reviewForm.ts'
import { editField, isShown } from '@/features/input-requests/utils/validateAnswers.ts'
import type { FieldEdit, RequestDraft } from '@/features/input-requests/utils/validateAnswers.ts'

import type { InputRequestField } from '@/shared/api/inputRequestModel.ts'
import { plainText } from '@/shared/lib/richText.ts'
import type MarkdownEditor from '@/shared/ui/MarkdownEditor.vue'

type EditorSuggest = InstanceType<typeof MarkdownEditor>['$props']['suggest']

const props = withDefaults(
  defineProps<{
    disabled: boolean
    draft: RequestDraft
    field: InputRequestField
    fields: readonly InputRequestField[]
    points: ReturnType<typeof useFolds>
    promptId: string
    refused: readonly string[]
    after?: string
    suggest?: EditorSuggest
    register: (id: string, control: { takeFocus: () => void } | null) => void
  }>(),
  { suggest: undefined, after: '' },
)
const emit = defineEmits<{ edit: [draft: RequestDraft]; submit: [] }>()
const preview = defineModel<boolean>('preview', { default: false })
const { t } = useI18n()

// Keep the slot stable when the point opens before its answer reveals a nested verdict.
const under = computed(() => childrenOf(props.fields, props.field.id))
const children = computed(() =>
  under.value.filter(
    (child) =>
      isShown(child, props.draft.answers) ||
      (props.field.type === 'verdict' && child.type !== 'verdict'),
  ),
)
/** The verdict that lets a field hanging from a point be answered. */
const afterOf = (field: InputRequestField) =>
  field.under ? t(`requests.review.verdict.${field.under.option}`) : ''
const held = computed(() => !isShown(props.field, props.draft.answers))
const way = computed(() => wayOf(props.fields, props.field, props.draft))
const open = computed({
  get: () => props.points.isOpen(props.field.id),
  set: (value) => {
    if (value !== props.points.isOpen(props.field.id)) props.points.toggle(props.field.id)
  },
})
/** What Accept opens on a point, by its label. */
const opens = computed(() => {
  const opened = under.value.find((child) => child.under?.option === 'accept')
  return opened ? plainText(opened.label) : ''
})
const error = computed(() => {
  const { field } = props
  if (!props.refused.includes(field.id)) return ''
  if (field.type === 'verdict') return t('requests.review.missingVerdict')
  return field.under
    ? t('requests.review.missingUnder', { field: plainText(field.label) })
    : t(`requests.missing.${field.type}`)
})

const edit = (change: FieldEdit) => emit('edit', editField(props.draft, props.field.id, change))
const choose = (verdict: Verdict) =>
  emit('edit', chooseVerdict(props.fields, props.draft, props.field, verdict))

function bindControl(control: unknown) {
  props.register(props.field.id, control as { takeFocus: () => void } | null)
}
</script>

<template>
  <RequestVerdictRow
    v-if="field.type === 'verdict'"
    :ref="bindControl"
    v-model:open="open"
    v-model:preview="preview"
    :class="{ 'request-review-under': field.under && !after }"
    :comment="draft.comments[field.id]"
    :disabled="disabled"
    :error="error"
    :field="field"
    :opens="opens"
    :suggest="suggest"
    :value="draft.answers[field.id]"
    :way="way"
    @edit="edit"
    @submit="emit('submit')"
    @verdict="choose"
  >
    <template
      v-if="under.length"
      #under
    >
      <RequestReviewRow
        v-for="child in children"
        :key="child.id"
        v-bind="props"
        v-model:preview="preview"
        :after="afterOf(child)"
        :field="child"
        @edit="emit('edit', $event)"
        @submit="emit('submit')"
      />
    </template>
  </RequestVerdictRow>
  <template v-else>
    <RequestField
      :ref="bindControl"
      v-model:preview="preview"
      :class="{ 'request-review-under': field.under && !after }"
      :after="after"
      :held="held"
      :field="field"
      :model-value="draft.answers[field.id]"
      :comment="draft.comments[field.id]"
      :disabled="disabled"
      :error="error"
      :prompt-id="promptId"
      :suggest="suggest"
      @edit="edit"
      @submit="emit('submit')"
    />
    <RequestReviewRow
      v-for="child in children"
      :key="child.id"
      v-bind="props"
      v-model:preview="preview"
      :field="child"
      @edit="emit('edit', $event)"
      @submit="emit('submit')"
    />
  </template>
</template>
<style scoped>
/* What a point's answer opens stands under it, set in as an answer to it: by the step the
   point's own words stand in from its edge, so the opened rows start under those words. */
.request-review-under {
  margin-inline-start: var(--space-set-in);
}
</style>
