<script setup lang="ts">
/**
 * Conditions added to a card that is open: a quiet button under the list, and in its place, once
 * pressed, the field a new task's window has — a line is a condition, so a pasted list is as
 * many conditions as it has points.
 *
 * It stays in its place while the card is busy with another write, disabled, and is not drawn at
 * all where nothing can be written.
 */
import { computed, nextTick, ref, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { useDraftSource } from '@/widgets/work-item-inspector/utils/useDraftGuard.ts'
import { useInspectorMutation } from '@/widgets/work-item-inspector/utils/useInspectorMutation.ts'

import { useAskedCancel } from '@/features/discussion-thread/composables/useAskedCancel.ts'
import { checklistWith } from '@/features/discussion-thread/utils/stepPoints.ts'
import { conditionLines } from '@/features/work-item-compose/conditionLines.ts'

import { setWorkItemChecklist } from '@/shared/api/planningApi.ts'
import type { WorkItem } from '@/shared/api/planningModel.ts'
import { MAX_STEPS } from '@/shared/api/planningRecordRules.ts'
import { failureSentence } from '@/shared/lib/failureWords.ts'
import { moveFocus } from '@/shared/lib/moveFocus.ts'
import { useFocusThroughWait } from '@/shared/lib/useFocusThroughWait.ts'
import ConfirmStrip from '@/shared/ui/ConfirmStrip.vue'
import FailureAnswer from '@/shared/ui/FailureAnswer.vue'
import VButton from '@/shared/ui/VButton.vue'
import VIcon from '@/shared/ui/VIcon.vue'
import VTextInput from '@/shared/ui/VTextInput.vue'

const props = defineProps<{
  item: WorkItem
  writable: boolean
  /** Reads the card again after a write, done once what it shows is the write's. */
  reread: () => Promise<unknown>
}>()
const emit = defineEmits<{ refresh: [] }>()
const { t } = useI18n()

/** Writing was open for this card: a write under way closes it for a moment and moves nothing. */
const offered = ref(false)
watch(
  () => props.writable,
  (now) => {
    if (now) offered.value = true
  },
  { immediate: true },
)
const open = ref(false)
const text = ref('')
const form = useTemplateRef<HTMLFormElement>('form')
const opener = useTemplateRef<InstanceType<typeof VButton>>('opener')
const { pending, error, submit } = useInspectorMutation(
  () => props.item.work_item_id,
  () => props.reread(),
)
const frozen = computed(() => pending.value || !props.writable)
useDraftSource('conditions', () => open.value && text.value.trim() !== '')

const asked = computed(() => conditionLines(text.value, MAX_STEPS - props.item.checklist.length))
const count = computed(() => asked.value.conditions.length)
const issue = computed(() => {
  const found = asked.value.issue
  if (!found) return ''
  return t(found.kind === 'long' ? 'compose.conditionLong' : 'compose.conditionsMany', { ...found })
})
const hint = computed(() => (count.value ? '' : t('compose.conditionsHint')))
const refusal = computed(() => issue.value || error.value)
const addLabel = computed(() =>
  count.value ? t('commentSteps.add', count.value) : t('commentSteps.one'),
)
const dropQuestion = computed(() =>
  t('workItem.discard.question', { drafts: t('workItem.discard.conditions') }),
)
const canSend = computed(() => count.value > 0 && !issue.value && !frozen.value)

const field = () => form.value?.querySelector<HTMLElement>('textarea')
async function show() {
  open.value = true
  await nextTick()
  moveFocus(field())
}
async function close() {
  asking.value = false
  open.value = false
  text.value = ''
  await nextTick()
  moveFocus(opener.value?.$el as HTMLElement | undefined)
}
const { asking, cancel } = useAskedCancel(
  form,
  () => text.value.trim() === '',
  () => void close(),
)
/** The form goes once the card shows them: until then its button is disabled and takes no focus. */
async function send() {
  if (!canSend.value) return
  const { checklist, revision, work_item_id } = props.item
  const { conditions } = asked.value
  const written = await submit(() =>
    setWorkItemChecklist({
      id: work_item_id,
      items: checklistWith(checklist, conditions),
      expected_revision: revision,
    }),
  )
  if (written) await close()
}
/** Enter starts the next condition; Ctrl+Enter sends them, as it sends a comment. */
function key(event: KeyboardEvent) {
  if (event.key !== 'Enter' || event.isComposing || !(event.ctrlKey || event.metaKey)) return
  event.preventDefault()
  void send()
}
// A write disables the field, which drops focus on the page; a refused one gives it back.
useFocusThroughWait(
  () => form.value,
  () => pending.value,
)
</script>

<template>
  <form
    v-if="open"
    ref="form"
    class="condition-form"
    @submit.prevent="send"
  >
    <VTextInput
      v-model="text"
      :label="t('commentSteps.one')"
      :placeholder="t('commentSteps.one')"
      :hint="hint"
      :error="failureSentence(refusal)"
      :rows="2"
      :disabled="frozen"
      hide-label
      @keydown="key"
    />
    <FailureAnswer :failure="refusal" />
    <div class="condition-actions">
      <VButton
        v-if="error"
        :disabled="pending"
        @click="emit('refresh')"
        >{{ t('workItem.refreshDraft') }}</VButton
      >
      <VButton
        :disabled="pending"
        @click="cancel"
        >{{ t('threads.cancel') }}</VButton
      >
      <VButton
        type="submit"
        variant="primary"
        :disabled="!canSend"
        >{{ addLabel }}</VButton
      >
    </div>
    <ConfirmStrip
      v-if="asking"
      tone="danger"
      :message="dropQuestion"
      :cancel-label="t('workItem.discard.keep')"
      :confirm-label="t('workItem.discard.confirm')"
      @cancel="asking = false"
      @confirm="close"
    />
  </form>
  <VButton
    v-else-if="offered"
    ref="opener"
    class="condition-open"
    variant="text"
    size="compact"
    :disabled="frozen"
    flush
    @click="show"
  >
    <VIcon
      name="plus"
      :size="16"
    />
    {{ t('commentSteps.one') }}
  </VButton>
</template>

<style scoped>
.condition-form {
  display: grid;
  gap: var(--space-2);
}

.condition-actions {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
  justify-content: end;
}

.condition-open {
  justify-self: start;
}
</style>
