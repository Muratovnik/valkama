<script setup lang="ts">
/**
 * «Split off a part» of a task: a new card beside it, under the same parent and accepted as it is,
 * that takes the conditions chosen here, each with its tick. The server sets the part's parent,
 * state and acceptance from the task, so the window asks only what it is called and which of
 * the task's open conditions it takes; those done stay with the task, which did them.
 *
 * «Create» is not available until the part has a title and at least one condition, the reason
 * under the conditions: a part with none is a new card, which «New work» files. A task somebody
 * else holds names its holder at the foot, whose work the conditions leave. A refused write
 * keeps the window with what was chosen, its reason at the foot.
 */
import { computed, ref, useId, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import StepChoices from '@/entities/work-item/components/StepChoices.vue'
import { useOtherHolder } from '@/entities/work-item/composables/useOtherHolder.ts'
import { writeFailure } from '@/entities/work-item/utils/writeFailure.ts'

import { splitWorkItem } from '@/shared/api/planningDividingApi.ts'
import type { WorkItem } from '@/shared/api/planningModel.ts'
import type { FailureWords } from '@/shared/lib/failureWords.ts'
import { overLimit, TEXT_LIMITS } from '@/shared/lib/textLimit.ts'
import { useDialogWrite } from '@/shared/lib/useDialogWrite.ts'
import DialogFrame from '@/shared/ui/DialogFrame.vue'
import VButton from '@/shared/ui/VButton.vue'
import VTextInput from '@/shared/ui/VTextInput.vue'

const props = defineProps<{ item: WorkItem; open: boolean }>()
const emit = defineEmits<{ close: []; done: [] }>()
const { t } = useI18n()

const title = ref('')
const selectedConditions = ref<ReadonlyMap<string, string>>(new Map())
const chosen = computed({
  get: () => new Set(selectedConditions.value.keys()),
  set: (ids: ReadonlySet<string>) => {
    const current = new Map(props.item.checklist.map((step) => [step.id, step.text]))
    selectedConditions.value = new Map(
      [...ids].map((id) => [id, selectedConditions.value.get(id) ?? current.get(id) ?? '']),
    )
  },
})
const { acknowledge, busy, run, unconfirmed } = useDialogWrite(() => props.item.work_item_id)
const error = ref<FailureWords>('')
const { knowing, notice } = useOtherHolder(() => props.item, 'parts')
const hintId = useId()
const noteId = useId()

/** The conditions a part can take: those still open, in the task's order. */
const takeable = computed(() => props.item.checklist.filter((step) => !step.done))
const changed = computed(() => {
  const current = new Map(takeable.value.map((step) => [step.id, step.text]))
  return [...selectedConditions.value].some(([id, text]) => current.get(id) !== text)
})

function resetDraft() {
  title.value = ''
  chosen.value = new Set()
  error.value = ''
}
watch(() => props.item.work_item_id, resetDraft)

/** Why the part cannot be created yet; empty once it can. */
const blocked = computed(() => {
  if (changed.value) return t('workItem.dividing.split.changed')
  if (!title.value.trim()) return t('workItem.dividing.split.untitled')
  return chosen.value.size ? '' : t('workItem.dividing.split.unchosen')
})
/** Too long is said by the field itself, which keeps the words whole. */
const held = computed(
  () => Boolean(blocked.value) || overLimit(title.value.trim(), TEXT_LIMITS.title),
)
/** The press names what says why it is unavailable, or, once it is not, whose work it takes. */
const describedBy = computed(() => {
  if (blocked.value) return hintId
  return notice.value ? noteId : undefined
})

function clearSelection() {
  chosen.value = new Set()
}

async function submit() {
  if (!props.open || busy.value || unconfirmed.value || held.value) return
  error.value = ''
  await run(
    () =>
      splitWorkItem({
        from: props.item.reference,
        expected_revision: props.item.revision,
        title: title.value.trim(),
        steps: takeable.value.filter((step) => chosen.value.has(step.id)).map((step) => step.id),
        ...knowing(),
      }),
    () => {
      resetDraft()
      emit('done')
    },
    (failure) => {
      error.value = writeFailure(failure, t)
    },
  )
}
</script>

<template>
  <DialogFrame
    :open="open"
    :title="t('workItem.dividing.split.title')"
    :context="`${item.reference} · ${item.title}`"
    :close-label="t('workItem.dividing.split.keep')"
    :busy="busy"
    :writing="busy"
    :write-unconfirmed="unconfirmed"
    :error="error"
    :note="notice"
    :note-id="noteId"
    @acknowledge-write="acknowledge"
    @close="emit('close')"
    @submit="submit"
  >
    <div class="split-fields">
      <p class="split-intro">{{ t('workItem.dividing.split.intro') }}</p>
      <VTextInput
        v-model="title"
        class="split-title"
        :label="t('workItem.dividing.split.name')"
        :maxlength="TEXT_LIMITS.title"
        :disabled="busy"
        focus-on-open
        wraps
      />
      <section
        class="split-part"
        data-part="conditions"
      >
        <h3 class="split-heading">{{ t('workItem.dividing.split.conditions') }}</h3>
        <StepChoices
          v-model="chosen"
          :steps="takeable"
          :disabled="busy"
        />
      </section>
      <p
        v-if="blocked"
        :id="hintId"
        class="split-blocked"
      >
        {{ blocked }}
      </p>
      <VButton
        v-if="changed"
        size="compact"
        :disabled="busy"
        @click="clearSelection"
        >{{ t('workItem.dividing.split.clearSelection') }}</VButton
      >
    </div>
    <template #footer>
      <VButton
        :disabled="busy"
        @click="emit('close')"
        >{{ t('workItem.dividing.split.keep') }}</VButton
      >
      <VButton
        variant="primary"
        type="submit"
        :disabled="busy || unconfirmed || held"
        :aria-describedby="describedBy"
        >{{ t('workItem.dividing.split.submit') }}</VButton
      >
    </template>
  </DialogFrame>
</template>

<style scoped>
.split-fields,
.split-part {
  display: grid;
  gap: var(--space-3);
  min-width: 0;
}

.split-part {
  gap: var(--space-2);
}

.split-intro,
.split-blocked {
  margin: 0;
  color: var(--color-text-muted);
  font: var(--font-detail);
}

.split-heading {
  margin: 0;
  color: var(--color-text);
  font: var(--font-heading);
}
</style>
