<script setup lang="ts">
/**
 * «Put off»: when the work comes back, a day, a count of new comments, both, or the close of a
 * card (`UntilChoice`), why it waits, which the server takes nothing without and the owner
 * reads when the work comes back, and what is done then: the work goes back by itself, which is
 * what stands chosen, or the owner is asked first. Where the server says the card would go
 * elsewhere (`if_put_off`), the choice says so: back to triage, or the owner asked either way,
 * which leaves nothing to choose. A task somebody else holds names its holder at the foot, who
 * loses it (`useOtherHolder`).
 *
 * «Put off» is not available until both are said, and not for a day already gone or a count that
 * is no whole number from 1 to 999; the reason stands under the fields, where the press would have
 * been read, in the room of every reason it can come to say (`UntilReason`), so the value that
 * makes it available does not shrink the window. A refused write keeps the window open with all
 * that was chosen, and its reason stands in that same room, right under why it waits: at the
 * end of the form, it stood across the room's empty height from the last field.
 */
import { computed, ref, useId, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import UntilChoice, { untilProblem } from '@/entities/work-item/components/UntilChoice.vue'
import UntilReason from '@/entities/work-item/components/UntilReason.vue'
import type { CardSearchScope } from '@/entities/work-item/composables/useCardSearch.ts'
import { useOtherHolder } from '@/entities/work-item/composables/useOtherHolder.ts'
import { useUntilDay } from '@/entities/work-item/composables/useUntilDay.ts'
import { writeFailure } from '@/entities/work-item/utils/writeFailure.ts'

import { deferWorkItem } from '@/shared/api/planningClosingApi.ts'
import type { WorkItem } from '@/shared/api/planningModel.ts'
import type { PutOffThen } from '@/shared/api/planningRecordRules.ts'
import type { FailureWords } from '@/shared/lib/failureWords.ts'
import { overLimit, TEXT_LIMITS } from '@/shared/lib/textLimit.ts'
import { useDialogWrite } from '@/shared/lib/useDialogWrite.ts'
import DialogFrame from '@/shared/ui/DialogFrame.vue'
import SegmentedControl from '@/shared/ui/SegmentedControl.vue'
import VButton from '@/shared/ui/VButton.vue'
import VField from '@/shared/ui/VField.vue'
import VTextInput from '@/shared/ui/VTextInput.vue'

const props = defineProps<{
  item: WorkItem
  open: boolean
  /** Where a card to wait on is found. */
  scope: CardSearchScope
}>()
const emit = defineEmits<{ close: []; done: [] }>()
const { t } = useI18n()

const until = ref('')
const reason = ref('')
const then = ref<PutOffThen>('work')
const { acknowledge, busy, run, unconfirmed } = useDialogWrite(() => props.item.work_item_id)
const error = ref<FailureWords>('')
const { firstDay, refreshDay } = useUntilDay()
const { knowing, notice } = useOtherHolder(() => props.item, 'task')
const hintId = useId()
const noteId = useId()

function resetDraft() {
  until.value = ''
  reason.value = ''
  then.value = 'work'
  error.value = ''
}
watch(() => props.item.work_item_id, resetDraft)
watch(
  () => props.open,
  (open) => {
    if (open) refreshDay()
  },
  { immediate: true },
)

const alwaysAsks = computed(() => props.item.if_put_off === 'question')
const chosenThen = computed({
  get: () => (alwaysAsks.value ? 'ask' : then.value),
  set: (value) => {
    then.value = value
  },
})
const thenChoices = computed(() => {
  const back = props.item.if_put_off === 'triage' ? 'thenTriage' : 'thenWork'
  const goesBack = {
    label: t(`workItem.closeActions.defer.${back}`),
    value: 'work' as const,
    disabled: busy.value,
  }
  const asks = {
    label: t('workItem.closeActions.defer.thenAsk'),
    value: 'ask' as const,
    disabled: busy.value,
  }
  return alwaysAsks.value ? [asks] : [goesBack, asks]
})

/** Why it cannot be put off yet; empty once it can. */
const blocked = computed(() => {
  const problem = untilProblem(until.value, firstDay.value)
  if (problem) return t(problem)
  return reason.value.trim() ? '' : t('workItem.closeActions.defer.reasonMissing')
})
/** Too long is said by the field itself, which keeps the words whole. */
const held = computed(
  () => Boolean(blocked.value) || overLimit(reason.value.trim(), TEXT_LIMITS.reason),
)
/** The press names what says why it is unavailable, or, once it is not, whose work it takes. */
const describedBy = computed(() => {
  if (blocked.value) return hintId
  return notice.value ? noteId : undefined
})
/** The reason of its own it can come to say, besides the choice's. */
const ownReasons = computed(() => [t('workItem.closeActions.defer.reasonMissing')])

async function submit() {
  refreshDay()
  if (!props.open || busy.value || unconfirmed.value || held.value) return
  error.value = ''
  await run(
    () =>
      deferWorkItem({
        id: props.item.reference,
        until: until.value,
        reason: reason.value.trim(),
        then: chosenThen.value,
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
    :title="t('workItem.closeActions.defer.title')"
    :context="`${item.reference} · ${item.title}`"
    :close-label="t('workItem.closeActions.defer.keep')"
    :busy="busy"
    :writing="busy"
    :write-unconfirmed="unconfirmed"
    :note="notice"
    :note-id="noteId"
    @acknowledge-write="acknowledge"
    @close="emit('close')"
    @submit="submit"
  >
    <div class="defer-fields">
      <UntilChoice
        v-model:value="until"
        layout="stack"
        :scope="scope"
        :first-day="firstDay"
        :disabled="busy"
        focus-on-open
      />
      <VField
        as="div"
        :label="t('workItem.closeActions.defer.then')"
      >
        <SegmentedControl
          v-model="chosenThen"
          :label="t('workItem.closeActions.defer.then')"
          :options="thenChoices"
        />
      </VField>
      <VTextInput
        v-model="reason"
        class="defer-reason"
        :label="t('workItem.closeActions.defer.reason')"
        :maxlength="TEXT_LIMITS.reason"
        :disabled="busy"
      />
      <UntilReason
        :id="hintId"
        :reason="blocked"
        :also="ownReasons"
        :refusal="error"
      />
    </div>
    <template #footer>
      <VButton
        :disabled="busy"
        @click="emit('close')"
        >{{ t('workItem.closeActions.defer.keep') }}</VButton
      >
      <VButton
        variant="primary"
        type="submit"
        :disabled="busy || unconfirmed || held"
        :aria-describedby="describedBy"
        >{{ t('workItem.closeActions.defer.submit') }}</VButton
      >
    </template>
  </DialogFrame>
</template>

<style scoped>
.defer-fields {
  display: grid;
  gap: var(--space-3);
  min-width: 0;
}
</style>
