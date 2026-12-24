<script setup lang="ts">
import { computed, onBeforeUnmount, ref, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { useFailureText } from '@/widgets/work-item-inspector/utils/useFailureText.ts'

import { writeFailure } from '@/entities/work-item/utils/writeFailure.ts'

import { markTriageReviewed, planningRefusal } from '@/shared/api/planningApi.ts'
import type { WorkItem } from '@/shared/api/planningModel.ts'
import { typedFailure } from '@/shared/api/typedFailure.ts'
import { failureSentence } from '@/shared/lib/failureWords.ts'
import type { FailureWords } from '@/shared/lib/failureWords.ts'
import { placeFocus } from '@/shared/lib/scriptedFocus.ts'
import { useStateName } from '@/shared/lib/useStateName.ts'
import FailureAnswer from '@/shared/ui/FailureAnswer.vue'
import VButton from '@/shared/ui/VButton.vue'

const props = defineProps<{
  busy: boolean
  item: WorkItem
  /** Where the card stands among those the review goes through. */
  place: { position: number; total: number } | null
  /** The bar above already says that place. */
  placed?: boolean
  takeFocus?: boolean
}>()
const emit = defineEmits<{ changed: []; decided: [] }>()
const { t } = useI18n()
const stateName = useStateName()
const failureText = useFailureText()
const action = useTemplateRef<InstanceType<typeof VButton>>('action')
const sending = ref(false)
const error = ref<FailureWords>('')
const saved = ref(false)
let visit = 0
let active = true
onBeforeUnmount(() => {
  active = false
})

// A card an earlier review left can be left again: the mark then says when it was last seen.
const offered = computed(
  () => props.place !== null && props.item.triage_stack !== undefined && !saved.value,
)
const position = computed(() =>
  props.placed || !props.place
    ? ''
    : t('triageReview.position', { reference: props.item.reference, ...props.place }),
)
watch([() => props.item.work_item_id, () => props.item.revision], ([id], [prior]) => {
  if (id !== prior) visit++
  error.value = ''
  saved.value = false
})
watch(
  action,
  (button) => {
    if (button && props.takeFocus) placeFocus(button.$el as HTMLButtonElement)
  },
  { flush: 'post' },
)

const blocked = computed(() => sending.value || props.busy || !offered.value || undefined)
const stateLabel = computed(() =>
  props.item.state ? stateName(props.item.state) : t('workItem.category.triage'),
)
function preventRepeat(event: KeyboardEvent) {
  if (event.repeat) event.preventDefault()
}

async function keep() {
  if (sending.value || props.busy || !offered.value) return
  const { revision, work_item_id } = props.item
  const current = visit
  sending.value = true
  error.value = ''
  try {
    await markTriageReviewed(work_item_id, revision)
  } catch (error_) {
    if (active && visit === current && props.item.work_item_id === work_item_id)
      error.value =
        planningRefusal(error_) === null
          ? failureText(typedFailure(error_, 'mutation_failed'), 'triageReview.failed')
          : writeFailure(error_, t)
    return
  } finally {
    sending.value = false
  }
  if (!active || visit !== current || props.item.work_item_id !== work_item_id) return
  saved.value = true
  emit('decided')
  emit('changed')
}
</script>

<template>
  <div
    v-if="offered || sending || error"
    class="triage-decision"
  >
    <span v-if="position">{{ position }}</span>
    <VButton
      ref="action"
      size="compact"
      :aria-disabled="blocked"
      @keydown.enter="preventRepeat"
      @click="keep"
    >
      {{
        t('triageReview.keep', {
          state: stateLabel,
        })
      }}
    </VButton>
    <span
      v-if="error"
      class="triage-error"
      role="alert"
      >{{ failureSentence(error) }}</span
    >
    <FailureAnswer
      v-if="error"
      class="triage-error"
      :failure="error"
    />
  </div>
</template>

<style scoped>
.triage-decision {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
  align-items: center;
  font: var(--font-detail);
  overflow-wrap: anywhere;
}

.triage-error {
  flex-basis: 100%;
}
</style>
