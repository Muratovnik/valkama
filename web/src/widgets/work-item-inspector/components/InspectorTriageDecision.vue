<script setup lang="ts">
import { computed, onBeforeUnmount, ref, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { useFailureText } from '@/widgets/work-item-inspector/utils/useFailureText.ts'

import { markTriageReviewed, planningRefusal } from '@/shared/api/planningApi.ts'
import type { WorkItem } from '@/shared/api/planningModel.ts'
import { typedFailure } from '@/shared/api/typedFailure.ts'
import { placeFocus } from '@/shared/lib/scriptedFocus.ts'
import { useStateName } from '@/shared/lib/useStateName.ts'
import VButton from '@/shared/ui/VButton.vue'

const props = defineProps<{
  busy: boolean
  item: WorkItem
  queue: readonly string[]
  takeFocus?: boolean
}>()
const emit = defineEmits<{ changed: []; next: [reference: string | null] }>()
const { t } = useI18n()
const stateName = useStateName()
const failureText = useFailureText()
const action = useTemplateRef<InstanceType<typeof VButton>>('action')
const sending = ref(false)
const error = ref('')
const saved = ref(false)
let visit = 0
let active = true
onBeforeUnmount(() => {
  active = false
})

const position = computed(() => props.queue.indexOf(props.item.reference))
const offered = computed(
  () => position.value >= 0 && props.item.triage_stack?.seen_at === null && !saved.value,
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
  const { reference, revision, work_item_id } = props.item
  const current = visit
  const at = position.value
  const following = [...props.queue.slice(at + 1), ...props.queue.slice(0, at)]
  sending.value = true
  error.value = ''
  try {
    await markTriageReviewed(work_item_id, revision)
  } catch (error_) {
    if (active && visit === current && props.item.work_item_id === work_item_id)
      error.value =
        planningRefusal(error_)?.message ??
        failureText(typedFailure(error_, 'mutation_failed'), 'triageReview.failed')
    return
  } finally {
    sending.value = false
  }
  if (!active || visit !== current || props.item.work_item_id !== work_item_id) return
  saved.value = true
  // The stream may have removed another item while this decision was in flight.
  const remaining = new Set(props.queue.filter((entry) => entry !== reference))
  const next = following.find((entry) => remaining.has(entry)) ?? [...remaining][0] ?? null
  emit('next', next)
  emit('changed')
}
</script>

<template>
  <div
    v-if="offered || sending || error"
    class="triage-decision"
  >
    <span v-if="position >= 0">
      {{
        t('triageReview.position', {
          reference: item.reference,
          position: position + 1,
          total: queue.length,
        })
      }}
    </span>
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
      >{{ error }}</span
    >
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
