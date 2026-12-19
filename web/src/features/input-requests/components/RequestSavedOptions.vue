<script setup lang="ts">
import { computed, ref, useId } from 'vue'
import { useI18n } from 'vue-i18n'

import RequestOption from '@/features/input-requests/components/RequestOption.vue'
import { useOptionDescriptions } from '@/features/input-requests/composables/useOptionDescriptions.ts'

import type { InputAnswers, InputRequestOption } from '@/shared/api/inputRequestModel.ts'
import type { OptionActionResult } from '@/shared/api/optionActionModel.ts'
import RichText from '@/shared/ui/RichText.vue'
import VButton from '@/shared/ui/VButton.vue'
import VIcon from '@/shared/ui/VIcon.vue'

const props = defineProps<{
  options: readonly InputRequestOption[]
  value: InputAnswers[string] | undefined
  dense?: boolean
  excluded?: boolean
  labelId?: string
  own?: string
  results?: readonly OptionActionResult[]
}>()
const { t } = useI18n()
const options = computed(() => props.options)
const ownOption = computed(() => ({ id: '_own', label: t('requests.ownVariant') }))
const { isOpen, toggle, isChosen, viewOf } = useOptionDescriptions(options, () => props.value)
const id = useId()
const expanded = ref(false)
const selected = computed(() => options.value.filter((option) => isChosen(option.id)))
const remaining = computed(() => options.value.length - selected.value.length)
const folds = computed(
  () => remaining.value > 0 && (selected.value.length > 0 || props.own || props.excluded),
)
const rows = computed(() => (folds.value && !expanded.value ? selected.value : options.value))
const resultsOf = (option: string) => (isChosen(option) ? props.results : undefined)
const toggleLabel = computed(() => {
  if (expanded.value) return t('requests.hideOthers')
  return t(props.excluded ? 'requests.outsideGroup' : 'requests.otherOptions', {
    n: remaining.value,
  })
})
</script>
<template>
  <!-- A list drawn with no marks loses its role in some browsers, so the role stays said. -->
  <!-- eslint-disable-next-line vuejs-accessibility/no-redundant-roles -->
  <ul
    :id="id"
    role="list"
    :aria-labelledby="labelId"
    :class="{ 'comment-list-record': dense, 'request-answer-options': !dense }"
  >
    <li
      v-for="option in rows"
      :key="option.id"
    >
      <RequestOption
        :chosen="isChosen(option.id)"
        :open="isOpen(option.id)"
        :option="option"
        :dense="dense"
        :results="resultsOf(option.id)"
        :view="viewOf(option.id)"
        @update:open="toggle(option.id)"
      >
        <span
          v-if="dense"
          class="comment-list-mark"
          ><VIcon
            v-if="isChosen(option.id)"
            class="comment-list-check"
            name="check"
            :size="21"
        /></span>
      </RequestOption>
    </li>
    <li v-if="own">
      <RequestOption
        view="none"
        :option="ownOption"
        chosen
      >
        <template #below>
          <RichText :source="own" />
        </template>
      </RequestOption>
    </li>
  </ul>
  <VButton
    v-if="folds"
    variant="text"
    size="inline"
    :aria-controls="id"
    :aria-expanded="expanded"
    flush
    @click="expanded = !expanded"
    >{{ toggleLabel }}</VButton
  >
</template>
<style scoped>
.request-answer-options,
.comment-list-record {
  display: grid;
  min-width: 0;
  padding: 0;
  margin: 0;
  list-style: none;
}

/* In the box's place and of its size, so the words stand where they stood while it was a form.
   The check is drawn across the box's width, its strokes from one edge of it to the other. */
.comment-list-mark {
  position: relative;
  display: inline-block;
  inline-size: var(--font-size-interface);
  block-size: var(--font-size-interface);
  margin-inline-end: var(--space-2);
  translate: 0 calc((1lh - var(--font-size-interface)) / 2);
}

.comment-list-check {
  position: absolute;
  inset-block-start: 50%;
  inset-inline-start: 50%;
  translate: -50% -50%;
}

.request-answer-options {
  gap: var(--space-1);
}
</style>
